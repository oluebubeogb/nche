<?php

namespace App\Http\Controllers;

use App\Models\AuditLog;
use App\Models\Rule;
use App\Models\Site;
use App\Support\Crypto;
use App\Support\DecoyPolicy;
use App\Support\Features;
use App\Support\HostnameVerifier;
use App\Support\SitePublisher;
use App\Support\Totp;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/** Phase 2 and 3 site settings: decoy, links, devices, lock, face, proxy hostnames, alerts. */
class GateController extends Controller
{
    // ------------------------------------------------------------ decoy
    public function decoy(Request $request, Site $site)
    {
        $this->owns($request, $site);
        $data = $request->validate([
            'kind' => ['nullable', 'in:html,origin_path'],
            'html' => ['nullable', 'string', 'max:20000'],
            'origin_path' => ['nullable', 'string', 'max:200', 'regex:/^\/[A-Za-z0-9\/._~%-]*$/'],
            'title' => ['nullable', 'string', 'max:120'],
            'acknowledge' => ['nullable', 'boolean'],
        ]);
        if (($data['kind'] ?? null) !== null) {
            $this->feature($site, 'decoy');
            if (! ($data['acknowledge'] ?? false) && ! $site->decoy_ack_at) {
                return back()->withErrors(['acknowledge' => 'Confirm that you have read the search-engine warning first.']);
            }
            if ($data['kind'] === 'html') {
                $problems = DecoyPolicy::problems((string) ($data['html'] ?? ''));
                if ($problems) {
                    return back()->withErrors(['html' => implode(' ', $problems)]);
                }
            }
        }
        $site->forceFill([
            'decoy_kind' => $data['kind'] ?? null,
            'decoy_html' => isset($data['html']) ? DecoyPolicy::clean($data['html']) : null,
            'decoy_origin_path' => $data['origin_path'] ?? null,
            'decoy_title' => $data['title'] ?? null,
            'decoy_ack_at' => ($data['acknowledge'] ?? false) ? now() : $site->decoy_ack_at,
        ])->save();
        SitePublisher::bump($site);
        $this->audit($request, $site, 'decoy.update');

        return back()->with('success', $site->decoy_kind ? 'Decoy saved. It is served with noindex and no-store headers.' : 'Decoy turned off.');
    }

    // ------------------------------------------------------------ time windows
    public function timeWindow(Request $request, Site $site)
    {
        $this->owns($request, $site);
        $data = $request->validate([
            'scope' => ['required', 'string', 'max:120'],
            'days' => ['required', 'array', 'min:1'],
            'days.*' => ['integer', 'between:1,7'],
            'start' => ['required', 'regex:/^\d{2}:\d{2}$/'],
            'end' => ['required', 'regex:/^\d{2}:\d{2}$/'],
            'action' => ['required', 'in:block,decoy'],
        ]);
        if ($data['action'] === 'decoy') {
            $this->feature($site, 'decoy');
        }
        Rule::query()->create([
            'site_id' => $site->id, 'name' => 'Open hours '.$data['start'].'–'.$data['end'], 'type' => 'time_window',
            'scope' => $data['scope'], 'action' => $data['action'], 'priority' => 8, 'enabled' => true,
            'config' => ['days' => array_map('intval', $data['days']), 'start' => $data['start'], 'end' => $data['end'], 'tz' => $site->timezone ?: 'Africa/Lagos'],
        ]);
        SitePublisher::bump($site);
        $this->audit($request, $site, 'rule.time_window');

        return back()->with('success', 'Time window added.');
    }

    // ------------------------------------------------------------ gate rules (captcha / allow-only decoy)
    public function gateRule(Request $request, Site $site)
    {
        $this->owns($request, $site);
        $data = $request->validate([
            'type' => ['required', 'in:captcha,allow_only'],
            'scope' => ['required', 'string', 'max:120'],
            'values' => ['nullable', 'string', 'max:4000'],
            'action' => ['nullable', 'in:block,decoy'],
        ]);
        $values = array_values(array_filter(array_map('trim', preg_split('/\r\n|\r|\n|,/', (string) ($data['values'] ?? '')) ?: [])));
        if ($data['type'] === 'captcha') {
            Rule::query()->create(['site_id' => $site->id, 'name' => 'Captcha on '.$data['scope'], 'type' => 'captcha', 'scope' => $data['scope'], 'action' => 'challenge', 'priority' => 30, 'enabled' => true, 'config' => []]);
        } else {
            if (($data['action'] ?? 'block') === 'decoy') {
                $this->feature($site, 'decoy');
            }
            Rule::query()->create([
                'site_id' => $site->id, 'name' => 'Allow-only '.$data['scope'], 'type' => 'allow_only', 'scope' => $data['scope'], 'action' => $data['action'] ?? 'block', 'priority' => 6, 'enabled' => true,
                'config' => [
                    'ips' => array_values(array_filter($values, fn ($v) => ! preg_match('/^[A-Za-z]{2}$/', $v))),
                    'countries' => array_values(array_map('strtoupper', array_filter($values, fn ($v) => (bool) preg_match('/^[A-Za-z]{2}$/', $v)))),
                    'accept_trusted' => true,
                ],
            ]);
        }
        SitePublisher::bump($site);
        $this->audit($request, $site, 'rule.'.$data['type']);

        return back()->with('success', 'Rule added.');
    }

    // ------------------------------------------------------------ one-time links
    public function storeLink(Request $request, Site $site)
    {
        $this->owns($request, $site);
        $this->feature($site, 'links');
        $data = $request->validate([
            'label' => ['nullable', 'string', 'max:80'],
            'scope' => ['required', 'string', 'max:120'],
            'max_uses' => ['required', 'integer', 'between:1,100'],
            'hours' => ['required', 'integer', 'between:1,720'],
        ]);
        $token = rtrim(strtr(base64_encode(random_bytes(24)), '+/', '-_'), '=');
        DB::table('access_links')->insert([
            'id' => 'lnk_'.Str::ulid(), 'site_id' => $site->id, 'label' => $data['label'] ?? null, 'scope' => $data['scope'],
            'token_hash' => hash('sha256', $token), 'max_uses' => $data['max_uses'], 'uses' => 0,
            'expires_at' => now()->addHours($data['hours']), 'created_by' => $request->user()->id, 'created_at' => now(), 'updated_at' => now(),
        ]);
        $this->audit($request, $site, 'link.create');
        $path = $data['scope'] === 'site' ? '/' : (rtrim(str_replace('*', '', $data['scope']), '/') ?: '/');

        return back()->with('link', $path.'?k='.$token)->with('success', 'Link created. Copy it now: it is shown once.');
    }

    public function revokeLink(Request $request, Site $site, string $link)
    {
        $this->owns($request, $site);
        DB::table('access_links')->where('site_id', $site->id)->where('id', $link)->update(['expires_at' => now()->subSecond(), 'updated_at' => now()]);
        $this->audit($request, $site, 'link.revoke');

        return back()->with('success', 'Link revoked.');
    }

    // ------------------------------------------------------------ devices
    public function device(Request $request, Site $site, string $device)
    {
        $this->owns($request, $site);
        $data = $request->validate(['status' => ['required', 'in:trusted,revoked'], 'label' => ['nullable', 'string', 'max:80']]);
        DB::table('trusted_devices')->where('site_id', $site->id)->where('id', $device)->update([
            'status' => $data['status'], 'label' => $data['label'] ?? DB::raw('label'),
            'approved_at' => $data['status'] === 'trusted' ? now() : null, 'updated_at' => now(),
        ]);
        SitePublisher::bump($site);
        $this->audit($request, $site, 'device.'.$data['status']);

        return back()->with('success', $data['status'] === 'trusted' ? 'Device trusted.' : 'Device revoked.');
    }

    // ------------------------------------------------------------ multi-key lock
    public function storeLock(Request $request, Site $site)
    {
        $this->owns($request, $site);
        $this->feature($site, 'lock');
        $min = max(2, (int) (Features::forSite($site)['lock_min_boxes'] ?? 2));
        $data = $request->validate([
            'scope' => ['required', 'string', 'max:120'],
            'boxes' => ['required', 'integer', 'between:'.$min.',6'],
            'labels' => ['nullable', 'array'],
            'labels.*' => ['nullable', 'string', 'max:60'],
            'window_seconds' => ['required', 'integer', 'between:30,300'],
            'duress' => ['nullable', 'string', 'min:8', 'max:120'],
        ]);
        $configId = 'lck_'.Str::ulid();
        $enrol = DB::transaction(function () use ($site, $data, $configId) {
            $ruleId = Rule::query()->create(['site_id' => $site->id, 'name' => 'Lock '.$data['scope'], 'type' => 'lock', 'scope' => $data['scope'], 'action' => 'challenge', 'priority' => 5, 'enabled' => true, 'config' => ['boxes' => (int) $data['boxes']]])->id;
            DB::table('lock_configs')->insert([
                'id' => $configId, 'site_id' => $site->id, 'rule_id' => $ruleId, 'scope' => $data['scope'], 'window_seconds' => $data['window_seconds'],
                'min_boxes' => $data['boxes'], 'max_failures' => 4, 'lock_steps' => json_encode([900, 3600, 86400]),
                'duress_hash' => ! empty($data['duress']) ? self::duressHash($data['duress']) : null,
                'grant_ttl_s' => 43200, 'enabled' => true, 'created_at' => now(), 'updated_at' => now(),
            ]);
            $out = [];
            for ($i = 1; $i <= (int) $data['boxes']; $i++) {
                $out[] = $this->newKey($site, $configId, $i, (string) ($data['labels'][$i - 1] ?? 'Key '.$i));
            }

            return $out;
        });
        SitePublisher::bump($site);
        $this->audit($request, $site, 'lock.create');

        return back()->with('enrol', $enrol)->with('success', 'Lock created. Scan each code into a different authenticator now. They are shown once.');
    }

    public function reenrolKey(Request $request, Site $site, string $key)
    {
        $this->owns($request, $site);
        $row = DB::table('lock_keys')->join('lock_configs', 'lock_configs.id', '=', 'lock_keys.lock_config_id')
            ->where('lock_configs.site_id', $site->id)->where('lock_keys.id', $key)->select('lock_keys.*')->first();
        abort_unless($row, 404);
        $enrol = DB::transaction(function () use ($site, $row) {
            DB::table('lock_keys')->where('id', $row->id)->update(['active' => false, 'updated_at' => now()]);
            DB::table('recovery_codes')->where('key_id', $row->id)->whereNull('used_at')->update(['used_at' => now()]);

            return [$this->newKey($site, $row->lock_config_id, (int) $row->position, (string) $row->owner_label)];
        });
        $this->audit($request, $site, 'lock.reenrol');

        return back()->with('enrol', $enrol)->with('success', 'Key re-enrolled. The old authenticator and its recovery codes no longer work.');
    }

    public function destroyLock(Request $request, Site $site, string $lock)
    {
        $this->owns($request, $site);
        $config = DB::table('lock_configs')->where('site_id', $site->id)->where('id', $lock)->first();
        abort_unless($config, 404);
        DB::transaction(function () use ($config) {
            DB::table('recovery_codes')->where('lock_config_id', $config->id)->delete();
            DB::table('lock_keys')->where('lock_config_id', $config->id)->delete();
            DB::table('lock_configs')->where('id', $config->id)->delete();
            Rule::query()->where('id', $config->rule_id)->delete();
        });
        SitePublisher::bump($site);
        $this->audit($request, $site, 'lock.delete');

        return back()->with('success', 'Lock removed.');
    }

    public function duress(Request $request, Site $site, string $lock)
    {
        $this->owns($request, $site);
        $data = $request->validate(['duress' => ['nullable', 'string', 'min:8', 'max:120']]);
        DB::table('lock_configs')->where('site_id', $site->id)->where('id', $lock)->update(['duress_hash' => ! empty($data['duress']) ? self::duressHash($data['duress']) : null, 'updated_at' => now()]);
        $this->audit($request, $site, 'lock.duress');

        return back()->with('success', ! empty($data['duress']) ? 'Duress code saved.' : 'Duress code removed.');
    }

    public static function duressHash(string $code): string
    {
        return password_hash(trim($code), PASSWORD_ARGON2ID, ['memory_cost' => 19456, 'time_cost' => 2, 'threads' => 1]);
    }

    public static function recoveryHash(string $code): string
    {
        return hash('sha256', 'recovery:'.strtoupper(preg_replace('/[\s-]+/', '', $code) ?? ''));
    }

    /** @return array{label: string, position: int, secret: string, uri: string, recovery: array<int, string>} */
    private function newKey(Site $site, string $configId, int $position, string $label): array
    {
        $secret = Totp::secret();
        $keyId = 'lky_'.Str::ulid();
        DB::table('lock_keys')->insert([
            'id' => $keyId, 'lock_config_id' => $configId, 'position' => $position, 'owner_label' => $label,
            'secret_enc' => Crypto::encrypt($secret, 'lock_totp'), 'last_used_step' => 0, 'active' => true,
            'enrolled_at' => now(), 'created_at' => now(), 'updated_at' => now(),
        ]);
        $codes = [];
        for ($i = 0; $i < 5; $i++) {
            $raw = strtoupper(substr(str_replace(['=', '+', '/'], '', base64_encode(random_bytes(18))), 0, 24));
            $code = implode('-', str_split($raw, 6));
            $codes[] = $code;
            DB::table('recovery_codes')->insert(['id' => 'rcv_'.Str::ulid(), 'lock_config_id' => $configId, 'key_id' => $keyId, 'code_hash' => self::recoveryHash($code), 'created_at' => now()]);
        }
        // Neutral issuer: the authenticator app shows the site's name, never ours.
        $issuer = rawurlencode($site->name);
        $uri = 'otpauth://totp/'.$issuer.':'.rawurlencode($label).'?secret='.$secret.'&issuer='.$issuer.'&period=30&digits=6&algorithm=SHA1';

        return ['label' => $label, 'position' => $position, 'secret' => $secret, 'uri' => $uri, 'recovery' => $codes];
    }

    // ------------------------------------------------------------ face gate
    public function faceRule(Request $request, Site $site)
    {
        $this->owns($request, $site);
        $this->feature($site, 'face');
        $data = $request->validate(['scope' => ['required', 'string', 'max:120']]);
        Rule::query()->create(['site_id' => $site->id, 'name' => 'Face gate '.$data['scope'], 'type' => 'face', 'scope' => $data['scope'], 'action' => 'challenge', 'priority' => 4, 'enabled' => true, 'config' => []]);
        SitePublisher::bump($site);
        $this->audit($request, $site, 'face.rule');

        return back()->with('success', 'Face gate added.');
    }

    public function inviteFace(Request $request, Site $site)
    {
        $this->owns($request, $site);
        $this->feature($site, 'face');
        $data = $request->validate(['display_name' => ['required', 'string', 'max:80'], 'contact' => ['nullable', 'string', 'max:120']]);
        if (DB::table('face_subjects')->where('site_id', $site->id)->whereNull('deleted_at')->count() >= 25) {
            return back()->withErrors(['display_name' => 'The face gate is for small enrolled lists (25 people at most).']);
        }
        $subjectId = 'fsb_'.Str::ulid();
        $token = rtrim(strtr(base64_encode(random_bytes(24)), '+/', '-_'), '=');
        DB::table('face_subjects')->insert(['id' => $subjectId, 'site_id' => $site->id, 'display_name' => $data['display_name'], 'contact' => $data['contact'] ?? null, 'status' => 'invited', 'created_at' => now(), 'updated_at' => now()]);
        DB::table('face_invites')->insert(['id' => 'fin_'.Str::ulid(), 'site_id' => $site->id, 'subject_id' => $subjectId, 'token_hash' => hash('sha256', $token), 'expires_at' => now()->addDays(3), 'created_at' => now(), 'updated_at' => now()]);
        $this->audit($request, $site, 'face.invite');

        return back()->with('invite', '/'.$site->ui_prefix.'/e?i='.$token)->with('success', 'Invite created. Send this link to the person privately. It works once, for 3 days.');
    }

    public function deleteFace(Request $request, Site $site, string $subject)
    {
        $this->owns($request, $site);
        $row = DB::table('face_subjects')->where('site_id', $site->id)->where('id', $subject)->first();
        abort_unless($row, 404);
        DB::transaction(function () use ($row) {
            DB::table('face_templates')->where('subject_id', $row->id)->delete();
            DB::table('face_invites')->where('subject_id', $row->id)->delete();
            DB::table('face_subjects')->where('id', $row->id)->update(['status' => 'deleted', 'deleted_at' => now(), 'display_name' => 'Deleted person', 'contact' => null, 'consent_evidence' => json_encode(['withdrawn_at' => now()->toIso8601String()]), 'updated_at' => now()]);
        });
        $this->audit($request, $site, 'face.delete');

        return back()->with('success', 'All face templates for that person were deleted.');
    }

    public function exportFace(Request $request, Site $site, string $subject)
    {
        $this->owns($request, $site);
        $row = DB::table('face_subjects')->where('site_id', $site->id)->where('id', $subject)->first();
        abort_unless($row, 404);
        $templates = DB::table('face_templates')->where('subject_id', $row->id)->get(['id', 'provider', 'model', 'detector', 'dims', 'created_at']);
        $this->audit($request, $site, 'face.export');

        return response()->json([
            'subject' => ['id' => $row->id, 'display_name' => $row->display_name, 'contact' => $row->contact, 'status' => $row->status, 'consent_at' => $row->consent_at, 'consent_version' => $row->consent_version, 'consent_evidence' => json_decode((string) $row->consent_evidence, true)],
            'templates' => $templates,
            'note' => 'Face templates are stored encrypted as numeric embeddings. No photos are kept.',
        ], 200, ['Content-Disposition' => 'attachment; filename="face-subject-'.$row->id.'.json"']);
    }

    // ------------------------------------------------------------ proxy mode
    public function proxy(Request $request, Site $site)
    {
        $this->owns($request, $site);
        $this->feature($site, 'proxy');
        $data = $request->validate([
            'origin_url' => ['nullable', 'url:https,http', 'max:200'],
            'shell_mode' => ['nullable', 'in:template,url,auto'],
            'shell_ref' => ['nullable', 'string', 'max:200', 'regex:/^\/[A-Za-z0-9\/._~%-]*$/'],
            'shell_template' => ['nullable', 'string', 'max:60000'],
        ]);
        if (($data['shell_mode'] ?? null) === 'template' && ! str_contains((string) ($data['shell_template'] ?? ''), '<!--slot-->')) {
            return back()->withErrors(['shell_template' => 'The template needs a <!--slot--> marker where the challenge goes.']);
        }
        $site->forceFill([
            'mode' => ($data['origin_url'] ?? null) ? 'proxy' : $site->mode,
            'origin_url' => $data['origin_url'] ?? null,
            'shell_mode' => $data['shell_mode'] ?? null,
            'shell_ref' => $data['shell_ref'] ?? null,
            'shell_template' => $data['shell_template'] ?? null,
        ])->save();
        SitePublisher::bump($site);
        $this->audit($request, $site, 'proxy.update');

        return back()->with('success', 'Proxy settings saved.');
    }

    public function storeHostname(Request $request, Site $site)
    {
        $this->owns($request, $site);
        $this->feature($site, 'proxy');
        $data = $request->validate(['hostname' => ['required', 'string', 'max:253', 'regex:/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i']]);
        $host = strtolower($data['hostname']);
        $own = array_filter([parse_url((string) config('app.url'), PHP_URL_HOST), parse_url((string) config('nche.api_base_url'), PHP_URL_HOST), config('nche.edge_cname')]);
        if (in_array($host, $own, true)) {
            return back()->withErrors(['hostname' => 'That hostname belongs to the service itself.']);
        }
        if (DB::table('site_hostnames')->where('hostname', $host)->exists()) {
            return back()->withErrors(['hostname' => 'That hostname is already registered.']);
        }
        DB::table('site_hostnames')->insert(['id' => 'hst_'.Str::ulid(), 'site_id' => $site->id, 'hostname' => $host, 'verify_token' => Str::lower(Str::random(32)), 'active' => true, 'created_at' => now(), 'updated_at' => now()]);
        $this->audit($request, $site, 'hostname.add');

        return back()->with('success', 'Hostname added. Create the TXT and CNAME records, then press Verify.');
    }

    public function verifyHostname(Request $request, Site $site, string $hostname, HostnameVerifier $verifier)
    {
        $this->owns($request, $site);
        $row = DB::table('site_hostnames')->where('site_id', $site->id)->where('id', $hostname)->first();
        abort_unless($row, 404);
        $ok = $verifier->check($row);
        $this->audit($request, $site, $ok ? 'hostname.verified' : 'hostname.verify_failed');

        return back()->with($ok ? 'success' : 'error', $ok ? 'Verified. The edge can now issue a certificate on the first HTTPS visit.' : 'The TXT record was not found yet. DNS can take a few minutes.');
    }

    public function destroyHostname(Request $request, Site $site, string $hostname)
    {
        $this->owns($request, $site);
        DB::table('site_hostnames')->where('site_id', $site->id)->where('id', $hostname)->delete();
        $this->audit($request, $site, 'hostname.remove');

        return back()->with('success', 'Hostname removed. Its certificate will not be renewed.');
    }

    // ------------------------------------------------------------ alerts
    public function alerts(Request $request, Site $site)
    {
        $this->owns($request, $site);
        $data = $request->validate([
            'email' => ['nullable', 'email', 'max:160'],
            'whatsapp' => ['nullable', 'string', 'max:20', 'regex:/^\+?[0-9 ]{8,20}$/'],
            'kinds' => ['nullable', 'array'],
            'kinds.*' => ['in:lockout,new_device,duress,panic,lock_spike,face_spend,face_spoof,recovery_used,blocks'],
        ]);
        if (! empty($data['whatsapp'])) {
            $this->feature($site, 'whatsapp');
        }
        $site->forceFill(['alert_settings' => ['email' => $data['email'] ?? null, 'whatsapp' => $data['whatsapp'] ?? null, 'kinds' => $data['kinds'] ?? ['lockout', 'new_device', 'duress', 'panic', 'lock_spike', 'face_spend']]])->save();
        $this->audit($request, $site, 'alerts.update');

        return back()->with('success', 'Alert settings saved.');
    }

    private function feature(Site $site, string $feature): void
    {
        abort_unless(Features::allows($site, $feature), 403, 'Your plan does not include this feature.');
    }

    private function owns(Request $request, Site $site): void
    {
        abort_unless($site->account_id === $request->user()->account_id, 404);
    }

    private function audit(Request $request, Site $site, string $action): void
    {
        $parts = explode('.', (string) $request->ip());
        AuditLog::query()->create([
            'account_id' => $request->user()->account_id, 'user_id' => $request->user()->id, 'action' => $action, 'target' => $site->id,
            'ip_trunc' => count($parts) === 4 ? $parts[0].'.'.$parts[1].'.'.$parts[2].'.0' : '', 'ts' => now(),
        ]);
    }
}
