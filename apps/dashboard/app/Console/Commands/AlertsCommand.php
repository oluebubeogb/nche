<?php

namespace App\Console\Commands;

use App\Mail\SecurityAlertMail;
use App\Models\Site;
use App\Support\Alerts\WhatsAppProvider;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;

/** Sends pending alert_outbox rows in batches, at most one message per site and channel per ALERT_MIN_INTERVAL_S. */
class AlertsCommand extends Command
{
    protected $signature = 'nche:alerts {--limit=500}';

    protected $description = 'Send pending security alerts by email and WhatsApp';

    public function handle(WhatsAppProvider $whatsapp): int
    {
        $interval = max(30, (int) config('nche.alerts.min_interval_s', 300));
        $pending = DB::table('alert_outbox')->where('status', 'pending')->orderBy('created_at')->limit((int) $this->option('limit'))->get();
        $sent = 0;
        foreach ($pending->groupBy('site_id') as $siteId => $rows) {
            $site = Site::query()->find($siteId);
            if (! $site) {
                DB::table('alert_outbox')->whereIn('id', $rows->pluck('id'))->update(['status' => 'dropped', 'sent_at' => now()]);

                continue;
            }
            $settings = $site->alert_settings ?? [];
            $kinds = $settings['kinds'] ?? ['lockout', 'new_device', 'duress', 'panic', 'lock_spike', 'face_spend'];
            $wanted = $rows->filter(fn ($row) => in_array($row->kind, $kinds, true) || in_array($row->kind, ['duress', 'panic'], true));
            $skipped = $rows->reject(fn ($row) => $wanted->contains('id', $row->id));
            if ($skipped->isNotEmpty()) {
                DB::table('alert_outbox')->whereIn('id', $skipped->pluck('id'))->update(['status' => 'muted', 'sent_at' => now()]);
            }
            if ($wanted->isEmpty()) {
                continue;
            }
            $urgent = $wanted->contains(fn ($row) => in_array($row->kind, ['duress', 'panic'], true));
            $gate = 'alerts:'.$site->id;
            if (! $urgent && Cache::has($gate)) {
                continue; // Rate limited: stays pending and goes out in the next batch.
            }
            $items = $wanted->map(fn ($row) => ['kind' => $row->kind, 'summary' => $row->summary, 'at' => (string) $row->created_at])->values()->all();
            $email = $settings['email'] ?? $site->account?->users()->where('role', 'owner')->value('email');
            if ($email) {
                Mail::to($email)->send(new SecurityAlertMail($site->name, $items));
            }
            if (! empty($settings['whatsapp']) && ($site->account?->plan?->limits['whatsapp'] ?? false)) {
                $text = $site->name.': '.implode(' | ', array_map(fn ($item) => $item['summary'], array_slice($items, 0, 5)));
                $whatsapp->send((string) $settings['whatsapp'], $text);
            }
            DB::table('alert_outbox')->whereIn('id', $wanted->pluck('id'))->update(['status' => 'sent', 'sent_at' => now()]);
            Cache::put($gate, 1, $interval);
            $sent += count($items);
        }
        $this->info("Sent {$sent} alerts.");

        return self::SUCCESS;
    }
}
