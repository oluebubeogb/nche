<?php

namespace App\Http\Controllers;

use App\Models\ApiKey;
use App\Models\AuditLog;
use App\Models\DecisionEvent;
use App\Models\Plan;
use App\Models\Rule;
use App\Models\Site;
use App\Models\SiteMessage;
use App\Models\UsageCounter;
use App\Support\Crypto;
use App\Support\NoticeHtml;
use App\Support\SitePublisher;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Inertia\Inertia;

class SiteController extends Controller
{
    public function index(Request $request)
    {
        $sites = Site::query()->where('account_id', $request->user()->account_id)->orderBy('name')->get();

        return Inertia::render('Sites/Index', ['sites' => $sites]);
    }

    public function store(Request $request)
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:80'],
            'fail_mode' => ['required', 'in:open,closed'],
        ]);
        $plan = Plan::query()->find($request->user()->account->plan_code);
        $limit = (int) ($plan->limits['sites'] ?? 1);
        if (Site::query()->where('account_id', $request->user()->account_id)->count() >= $limit) {
            return back()->withErrors(['name' => 'This plan has no room for another site.']);
        }
        $site = Site::query()->create([
            'account_id' => $request->user()->account_id,
            'name' => $data['name'],
            'mode' => 'middleware',
            'fail_mode' => $data['fail_mode'],
            'ui_prefix' => config('nche.ui_prefix', '_s'),
            'cookie_name' => 'wk',
            'class_prefix' => 'x',
            'decision_timeout_ms' => 300,
            'theme' => [],
            'ui_classes' => [],
            'status' => 'active',
            'config_version' => 1,
        ]);
        foreach ([
            'block.title' => 'Request blocked',
            'block.body' => 'This request was not accepted.',
            'throttle.title' => 'Slow down',
            'throttle.body' => 'Too many requests. Try again in {retry_after} seconds.',
        ] as $key => $value) {
            SiteMessage::query()->create(['site_id' => $site->id, 'locale' => 'en', 'key' => $key, 'value' => $value]);
        }
        $this->audit($request, 'site.create', $site->id);

        return redirect()->route('sites.show', $site)->with('success', 'Site added.');
    }

    public function show(Request $request, Site $site)
    {
        $this->owns($request, $site);
        $period = now()->format('Y-m');
        $used = (int) UsageCounter::query()->where('site_id', $site->id)->where('period', $period)->value('decisions');
        $plan = Plan::query()->find($request->user()->account->plan_code);

        return Inertia::render('Sites/Show', [
            'site' => $site,
            'keys' => $site->keys()->orderByDesc('created_at')->get(['id', 'key_id', 'kind', 'last_used_at', 'revoked_at', 'created_at']),
            'rules' => $site->rules()->orderBy('priority')->get(),
            'messages' => $site->messages()->get(),
            'usage' => ['used' => $used, 'limit' => (int) ($plan->limits['decisions'] ?? 0), 'period' => $period],
            'snippets' => $this->snippets($site),
            'features' => \App\Support\Features::forSite($site),
            'gates' => $this->gates($site),
            'flash_once' => [
                'link' => session('link'),
                'invite' => session('invite'),
                'enrol' => $this->withQr((array) session('enrol', [])),
            ],
            'preview' => NoticeHtml::render(
                (string) ($site->messages()->where('key', 'block.title')->value('value') ?: 'Request blocked'),
                (string) ($site->messages()->where('key', 'block.body')->value('value') ?: 'This request was not accepted.'),
                'block',
                $site->theme ?? [],
                $site->ui_classes ?? [],
                $site->class_prefix ?: 'x',
            ),
        ]);
    }

    public function update(Request $request, Site $site)
    {
        $this->owns($request, $site);
        $data = $request->validate([
            'name' => ['required', 'string', 'max:80'],
            'fail_mode' => ['required', 'in:open,closed'],
            'ui_prefix' => ['required', 'regex:/^[a-z0-9_-]{1,24}$/'],
            'cookie_name' => ['required', 'regex:/^[a-z0-9_-]{1,24}$/'],
            'class_prefix' => ['required', 'regex:/^[a-z0-9_-]{1,12}$/'],
            'theme' => ['array'],
            'ui_classes' => ['array'],
            'messages' => ['array'],
        ]);
        if (str_contains(strtolower($data['ui_prefix'].$data['cookie_name'].$data['class_prefix']), 'nche')) {
            return back()->withErrors(['ui_prefix' => 'Visitor-facing names stay neutral.']);
        }
        $site->update([
            'name' => $data['name'],
            'fail_mode' => $data['fail_mode'],
            'ui_prefix' => $data['ui_prefix'],
            'cookie_name' => $data['cookie_name'],
            'class_prefix' => $data['class_prefix'],
            'theme' => $data['theme'] ?? [],
            'ui_classes' => $data['ui_classes'] ?? [],
        ]);
        foreach (($data['messages'] ?? []) as $key => $value) {
            if (! is_string($key) || ! is_string($value)) {
                continue;
            }
            SiteMessage::query()->updateOrCreate(
                ['site_id' => $site->id, 'locale' => 'en', 'key' => $key],
                ['value' => $value],
            );
        }
        SitePublisher::bump($site);
        $this->audit($request, 'site.update', $site->id);

        return back()->with('success', 'Site saved.');
    }

    public function storeKey(Request $request, Site $site)
    {
        $this->owns($request, $site);
        $secret = 'sk_live_'.rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
        $keyId = 'key_'.Str::ulid();
        ApiKey::query()->create([
            'site_id' => $site->id,
            'key_id' => $keyId,
            'kind' => 'secret',
            'secret_enc' => Crypto::encrypt($secret, 'api_secret'),
            'secret_hash' => hash('sha256', $secret),
        ]);
        SitePublisher::bump($site);
        $this->audit($request, 'key.create', $keyId);

        return back()->with('secret', $secret)->with('key_id', $keyId);
    }

    public function revokeKey(Request $request, Site $site, ApiKey $apiKey)
    {
        $this->owns($request, $site);
        abort_unless($apiKey->site_id === $site->id, 404);
        $apiKey->update(['revoked_at' => now()]);
        SitePublisher::bump($site);
        $this->audit($request, 'key.revoke', $apiKey->key_id);

        return back()->with('success', 'Key revoked.');
    }

    public function rotateKey(Request $request, Site $site, ApiKey $apiKey)
    {
        $this->revokeKey($request, $site, $apiKey);

        return $this->storeKey($request, $site);
    }

    public function storeRule(Request $request, Site $site)
    {
        $this->owns($request, $site);
        $data = $request->validate([
            'template' => ['nullable', 'string'],
            'name' => ['nullable', 'string', 'max:80'],
            'type' => ['nullable', 'in:ip,country,allow_only,ua,rate_limit,login_guard'],
            'scope' => ['nullable', 'string', 'max:120'],
            'action' => ['nullable', 'in:allow,block,throttle'],
            'priority' => ['nullable', 'integer'],
            'values' => ['nullable', 'string', 'max:4000'],
            'limit' => ['nullable', 'integer', 'min:1'],
            'window_s' => ['nullable', 'integer', 'min:1'],
        ]);
        $template = $this->templates()[$data['template'] ?? ''] ?? null;
        if ($template) {
            Rule::query()->create(['site_id' => $site->id] + $template);
        } else {
            $values = array_values(array_filter(array_map('trim', preg_split('/\r\n|\r|\n|,/', (string) ($data['values'] ?? '')) ?: [])));
            $type = $data['type'] ?? 'ip';
            $config = match ($type) {
                'country' => ['countries' => $values],
                'allow_only' => ['ips' => array_values(array_filter($values, fn ($v) => ! preg_match('/^[A-Za-z]{2}$/', $v))), 'countries' => array_values(array_filter($values, fn ($v) => (bool) preg_match('/^[A-Za-z]{2}$/', $v)))],
                'ua' => ['categories' => $values ?: ['ai_crawler', 'headless'], 'allow_verified_search' => true],
                'rate_limit' => ['limit' => (int) ($data['limit'] ?? 60), 'window_s' => (int) ($data['window_s'] ?? 60), 'subject' => 'ip'],
                'login_guard' => ['max_failures' => (int) ($data['limit'] ?? 5), 'window_s' => (int) ($data['window_s'] ?? 900), 'lockout_s' => 900, 'ip_max_failures' => 20],
                default => ['values' => $values],
            };
            Rule::query()->create([
                'site_id' => $site->id,
                'name' => $data['name'] ?: 'Custom rule',
                'type' => $type,
                'scope' => $data['scope'] ?: 'site',
                'action' => $data['action'] ?: 'block',
                'priority' => (int) ($data['priority'] ?? 100),
                'enabled' => true,
                'config' => $config,
            ]);
        }
        SitePublisher::bump($site);
        $this->audit($request, 'rule.create', $site->id);

        return back()->with('success', 'Rule saved.');
    }

    public function updateRule(Request $request, Site $site, Rule $rule)
    {
        $this->owns($request, $site);
        abort_unless($rule->site_id === $site->id, 404);
        $data = $request->validate(['enabled' => ['required', 'boolean']]);
        $rule->update(['enabled' => $data['enabled']]);
        SitePublisher::bump($site);

        return back();
    }

    public function destroyRule(Request $request, Site $site, Rule $rule)
    {
        $this->owns($request, $site);
        abort_unless($rule->site_id === $site->id, 404);
        $rule->delete();
        SitePublisher::bump($site);

        return back()->with('success', 'Rule removed.');
    }

    public function panic(Request $request, Site $site)
    {
        $this->owns($request, $site);
        $mode = $request->input('mode') === 'decoy' && \App\Support\Features::allows($site, 'decoy') ? 'decoy' : 'block';
        $turnOn = ! $site->panic_locked_at;
        // Turning panic on bumps the grant epoch, which revokes every outstanding grant cookie at once.
        $site->forceFill([
            'panic_locked_at' => $turnOn ? now() : null,
            'panic_mode' => $mode,
            'grant_epoch' => $turnOn ? ((int) $site->grant_epoch) + 1 : (int) $site->grant_epoch,
        ])->save();
        SitePublisher::bump($site);
        $this->audit($request, $turnOn ? 'panic.on' : 'panic.off', $site->id);
        if ($turnOn) {
            \Illuminate\Support\Facades\DB::table('alert_outbox')->insert(['id' => 'alr_'.\Illuminate\Support\Str::ulid(), 'site_id' => $site->id, 'kind' => 'panic', 'summary' => 'The panic switch was turned on from the dashboard.', 'meta' => json_encode(['mode' => $mode]), 'status' => 'pending', 'created_at' => now()]);
        }

        return back()->with('success', $turnOn ? ($mode === 'decoy' ? 'Panic is on. Every grant was revoked and visitors see the decoy.' : 'Panic is on. Every grant was revoked and visitors are blocked.') : 'Panic is off.');
    }

    public function logs(Request $request)
    {
        $siteIds = Site::query()->where('account_id', $request->user()->account_id)->pluck('id');
        $query = DecisionEvent::query()->whereIn('site_id', $siteIds)->orderByDesc('ts');
        if ($request->filled('decision')) {
            $query->where('decision', $request->string('decision'));
        }
        if ($request->filled('site')) {
            $query->where('site_id', $request->string('site'));
        }
        $events = $query->limit(80)->get();
        if ($request->wantsJson() || $request->query('format') === 'json') {
            return response()->json(['events' => $events]);
        }

        return Inertia::render('Logs/Index', [
            'events' => $events,
            'sites' => Site::query()->where('account_id', $request->user()->account_id)->get(['id', 'name']),
        ]);
    }

    private function owns(Request $request, Site $site): void
    {
        abort_unless($site->account_id === $request->user()->account_id, 404);
    }

    private function audit(Request $request, string $action, string $target): void
    {
        $ip = (string) $request->ip();
        $parts = explode('.', $ip);
        $trunc = count($parts) === 4 ? $parts[0].'.'.$parts[1].'.'.$parts[2].'.0' : '';
        AuditLog::query()->create([
            'account_id' => $request->user()->account_id,
            'user_id' => $request->user()->id,
            'action' => $action,
            'target' => $target,
            'ip_trunc' => $trunc,
            'ts' => now(),
        ]);
    }

    /** @return array<string, array{name: string, type: string, scope: string, action: string, priority: int, config: array<string, mixed>, enabled: bool}> */
    private function templates(): array
    {
        return [
            'ai' => ['name' => 'Block AI crawlers', 'type' => 'ua', 'scope' => 'site', 'action' => 'block', 'priority' => 10, 'enabled' => true, 'config' => ['categories' => ['ai_crawler', 'ai_agent', 'headless'], 'allow_verified_search' => true]],
            'scrapers' => ['name' => 'Block scrapers', 'type' => 'ua', 'scope' => 'site', 'action' => 'block', 'priority' => 15, 'enabled' => true, 'config' => ['categories' => ['scraper'], 'allow_verified_search' => true]],
            'login' => ['name' => 'Protect login', 'type' => 'login_guard', 'scope' => '/login*', 'action' => 'block', 'priority' => 20, 'enabled' => true, 'config' => ['max_failures' => 5, 'window_s' => 900, 'lockout_s' => 900, 'ip_max_failures' => 20]],
            'search_rate' => ['name' => 'Rate limit search', 'type' => 'rate_limit', 'scope' => '/search*', 'action' => 'throttle', 'priority' => 40, 'enabled' => true, 'config' => ['limit' => 30, 'window_s' => 60, 'subject' => 'ip']],
            'site_rate' => ['name' => 'Site rate limit', 'type' => 'rate_limit', 'scope' => 'site', 'action' => 'throttle', 'priority' => 50, 'enabled' => true, 'config' => ['limit' => 60, 'window_s' => 60, 'subject' => 'ip']],
        ];
    }

    /** @return array<string, string> */
    private function snippets(Site $site): array
    {
        $base = (string) config('nche.api_base_url');
        $baseLiteral = $base !== '' ? $base : 'process.env.NCHE_API_BASE_URL';

        return [
            'express' => "import express from 'express'\nimport { createMiddleware, mountAssets } from '@nche/sdk-node'\n\nconst app = express()\napp.disable('x-powered-by')\napp.use(createMiddleware({\n  baseUrl: process.env.NCHE_API_BASE_URL,\n  keyId: process.env.GUARD_KEY_ID,\n  secret: process.env.GUARD_SECRET,\n  layout: (fragment) => yourLayout(fragment),\n}))\nmountAssets(app, '{$site->ui_prefix}')\n",
            'laravel' => "composer require nche/sdk-laravel\n\n// bootstrap/app.php\n\$middleware->appendToGroup('web', \\Nche\\Guard\\GuardMiddleware::class);\n\n// .env\nNCHE_API_BASE_URL={$base}\nGUARD_KEY_ID=\nGUARD_SECRET=\nGUARD_LAYOUT=layouts.app\n",
            'next' => "import { decideNext } from '@nche/sdk-next'\nimport { NextResponse } from 'next/server'\n\nexport async function middleware(request) {\n  const result = await decideNext(request, {\n    baseUrl: process.env.NCHE_API_BASE_URL,\n    keyId: process.env.GUARD_KEY_ID,\n    secret: process.env.GUARD_SECRET,\n  })\n  if (result.action === 'next') return NextResponse.next()\n  if (result.action === 'rewrite') {\n    const url = request.nextUrl.clone()\n    url.pathname = result.pathname\n    const response = NextResponse.rewrite(url)\n    for (const [key, value] of Object.entries(result.headers)) response.headers.set(key, value)\n    return response\n  }\n  return new NextResponse(result.html, { status: result.status, headers: result.headers })\n}\n",
            'snippet' => "<script src=\"/{$site->ui_prefix}/gate.js\" data-bots=\"GPTBot,ClaudeBot,CCBot,PerplexityBot,Bytespider,HeadlessChrome\" data-title=\"Request blocked\" data-body=\"This request was not accepted.\"></script>\n",
            'note' => $base === '' ? 'Set NCHE_API_BASE_URL before copying these snippets.' : 'API base comes from the server environment: '.$baseLiteral,
        ];
    }

    /** @return array<string, mixed> */
    private function gates(Site $site): array
    {
        $db = \Illuminate\Support\Facades\DB::class;
        $locks = $db::table('lock_configs')->where('site_id', $site->id)->orderBy('created_at')->get(['id', 'rule_id', 'scope', 'window_seconds', 'min_boxes', 'enabled', 'created_at', \Illuminate\Support\Facades\DB::raw('(duress_hash is not null) as has_duress')]);
        $keys = $db::table('lock_keys')->whereIn('lock_config_id', $locks->pluck('id'))->where('active', true)->orderBy('position')->get(['id', 'lock_config_id', 'position', 'owner_label', 'enrolled_at']);
        $recovery = $db::table('recovery_codes')->whereIn('lock_config_id', $locks->pluck('id'))->whereNull('used_at')->selectRaw('key_id, count(*) as left_count')->groupBy('key_id')->pluck('left_count', 'key_id');

        return [
            'locks' => $locks->map(fn ($lock) => [
                ...(array) $lock,
                'has_duress' => (bool) $lock->has_duress,
                'keys' => $keys->where('lock_config_id', $lock->id)->values()->map(fn ($key) => [...(array) $key, 'recovery_left' => (int) ($recovery[$key->id] ?? 0)]),
            ]),
            'links' => $db::table('access_links')->where('site_id', $site->id)->orderByDesc('created_at')->limit(50)->get(['id', 'label', 'scope', 'max_uses', 'uses', 'expires_at', 'created_at']),
            'devices' => $db::table('trusted_devices')->where('site_id', $site->id)->orderByDesc('last_seen_at')->limit(100)->get(['id', 'label', 'status', 'source', 'approved_at', 'last_seen_at']),
            'faces' => $db::table('face_subjects')->where('site_id', $site->id)->whereNull('deleted_at')->orderBy('created_at')->get(['id', 'display_name', 'status', 'consent_at', 'created_at']),
            'hostnames' => $db::table('site_hostnames')->where('site_id', $site->id)->orderBy('created_at')->get(['id', 'hostname', 'verify_token', 'verified_at', 'tls_status', 'last_checked_at', 'check_failures'])->map(fn ($row) => [
                ...(array) $row,
                'txt_name' => \App\Support\HostnameVerifier::recordName($row->hostname),
                'txt_value' => \App\Support\HostnameVerifier::recordValue((string) $row->verify_token),
            ]),
            'edge_cname' => (string) config('nche.edge_cname'),
            'alerts' => $site->alert_settings ?? ['email' => null, 'whatsapp' => null, 'kinds' => ['lockout', 'new_device', 'duress', 'panic', 'lock_spike', 'face_spend']],
        ];
    }

    /** Adds an SVG QR code to each freshly enrolled key. Rendered server side so the secret never leaves this response. */
    private function withQr(array $enrol): array
    {
        return array_map(function ($key) {
            $key['qr'] = \App\Support\QrSvg::render((string) $key['uri']);

            return $key;
        }, $enrol);
    }
}
