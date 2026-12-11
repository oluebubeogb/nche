<?php

namespace App\Console\Commands;

use App\Mail\BillingReminderMail;
use App\Mail\UsageNoticeMail;
use App\Models\Account;
use App\Models\AlertChannel;
use App\Models\BotSignature;
use App\Models\DecisionEvent;
use App\Models\Plan;
use App\Models\Subscription;
use App\Models\UsageCounter;
use App\Support\SitePublisher;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Mail;

class SyncPlansCommand extends Command
{
    protected $signature = 'nche:sync-plans';

    protected $description = 'Upsert plan prices and limits from the environment';

    public function handle(): int
    {
        foreach (config('nche.plans') as $code => $plan) {
            Plan::query()->updateOrCreate(['code' => $code], [
                'name' => $plan['name'],
                'price_kobo_monthly' => $plan['price_kobo_monthly'],
                'limits' => $plan['limits'],
                'checkout_enabled' => $plan['checkout'],
            ]);
        }
        $this->info('Plans synced.');

        return 0;
    }
}

class BillingRemindCommand extends Command
{
    protected $signature = 'billing:remind';

    protected $description = 'Email owners 7, 3, and 1 days before a period ends';

    public function handle(): int
    {
        $map = [7 => 'reminder_7_at', 3 => 'reminder_3_at', 1 => 'reminder_1_at'];
        Subscription::query()->where('status', 'active')->whereNotNull('current_period_end')->each(function (Subscription $subscription) use ($map): void {
            $daysLeft = (int) round(now()->startOfDay()->diffInDays($subscription->current_period_end->copy()->startOfDay(), false));
            if (! isset($map[$daysLeft]) || $subscription->{$map[$daysLeft]}) {
                return;
            }
            $account = $subscription->account;
            $owner = $account?->users()->where('role', 'owner')->first();
            if (! $owner) {
                return;
            }
            Mail::to($owner->email)->send(new BillingReminderMail($account->name, $subscription->plan_code, $daysLeft));
            $subscription->update([$map[$daysLeft] => now()]);
        });

        return 0;
    }
}

class BillingExpireCommand extends Command
{
    protected $signature = 'billing:expire';

    protected $description = 'Drop accounts to Free after the grace period';

    public function handle(): int
    {
        Subscription::query()
            ->where('status', 'active')
            ->where('plan_code', '!=', 'free')
            ->whereNotNull('grace_until')
            ->where('grace_until', '<', now())
            ->each(function (Subscription $subscription): void {
                $subscription->update(['plan_code' => 'free', 'status' => 'expired']);
                Account::query()->where('id', $subscription->account_id)->update(['plan_code' => 'free']);
                SitePublisher::bumpAccount($subscription->account_id);
            });

        return 0;
    }
}

class UsageNotifyCommand extends Command
{
    protected $signature = 'usage:notify';

    protected $description = 'Email at 80% and 100% of the monthly decision allowance';

    public function handle(): int
    {
        $period = now()->format('Y-m');
        UsageCounter::query()->where('period', $period)->orderBy('site_id')->each(function (UsageCounter $row): void {
            $site = \App\Models\Site::query()->find($row->site_id);
            if (! $site) {
                return;
            }
            $account = $site->account;
            $plan = Plan::query()->find($account->plan_code);
            $limit = (int) ($plan->limits['decisions'] ?? 0);
            if ($limit < 1) {
                return;
            }
            $ratio = ((int) $row->decisions) / $limit;
            $mark = null;
            if ($ratio >= 1 && ! $row->notified_100_at) {
                $mark = 'notified_100_at';
            } elseif ($ratio >= 0.8 && ! $row->notified_80_at) {
                $mark = 'notified_80_at';
            }
            if (! $mark) {
                return;
            }
            $channel = AlertChannel::query()->where('account_id', $account->id)->where('channel', 'email')->where('enabled', true)->first();
            if ($channel) {
                Mail::to($channel->target)->send(new UsageNoticeMail($site->name, (int) round($ratio * 100)));
            }
            UsageCounter::query()->where('site_id', $row->site_id)->where('period', $row->period)->update([$mark => now()]);
        });

        return 0;
    }
}

class PurgeIpsCommand extends Command
{
    protected $signature = 'events:purge-ips';

    protected $description = 'Clear full IP addresses older than 7 days';

    public function handle(): int
    {
        DecisionEvent::query()->whereNotNull('ip_full')->where('ts', '<', now()->subDays(7))->update(['ip_full' => null]);

        return 0;
    }
}

class EnsurePartitionsCommand extends Command
{
    protected $signature = 'events:ensure-partitions';

    protected $description = 'Add next month event partition on Postgres';

    public function handle(): int
    {
        if (DB::getDriverName() !== 'pgsql') {
            $this->info('Partitions are a Postgres feature. Skipped.');

            return 0;
        }
        $start = now()->addMonth()->startOfMonth();
        $end = $start->copy()->addMonth();
        $name = 'events_'.$start->format('Y_m');
        DB::statement("create table if not exists {$name} partition of events for values from ('{$start->toDateString()}') to ('{$end->toDateString()}')");
        $this->info($name);

        return 0;
    }
}

class SyncBotRangesCommand extends Command
{
    protected $signature = 'bots:sync-ranges';

    protected $description = 'Refresh published crawler IP ranges when BOT_RANGE_SOURCES is set';

    public function handle(): int
    {
        $raw = (string) env('BOT_RANGE_SOURCES', '');
        if ($raw === '') {
            $this->info('BOT_RANGE_SOURCES is empty. Nothing to fetch.');

            return 0;
        }
        $sources = json_decode($raw, true);
        if (! is_array($sources)) {
            $this->error('BOT_RANGE_SOURCES must be a JSON array.');

            return 1;
        }
        foreach ($sources as $source) {
            $name = $source['name'] ?? null;
            $url = $source['url'] ?? null;
            if (! is_string($name) || ! is_string($url)) {
                continue;
            }
            try {
                $response = Http::timeout(10)->get($url);
            } catch (\Throwable) {
                $this->warn('Could not fetch '.$name);
                continue;
            }
            if (! $response->ok()) {
                continue;
            }
            $ranges = $response->json('prefixes') ?? $response->json('ipv4') ?? $response->json();
            $cidrs = [];
            if (is_array($ranges)) {
                foreach ($ranges as $row) {
                    if (is_string($row)) {
                        $cidrs[] = $row;
                    } elseif (is_array($row)) {
                        foreach (['ipv4Prefix', 'ipv6Prefix', 'cidr'] as $key) {
                            if (isset($row[$key]) && is_string($row[$key])) {
                                $cidrs[] = $row[$key];
                            }
                        }
                    }
                }
            }
            BotSignature::query()->where('name', $name)->update(['ip_ranges' => array_values(array_unique($cidrs))]);
        }

        return 0;
    }
}

class ProbeCommand extends Command
{
    protected $signature = 'nche:probe';

    protected $description = 'Exit 0 when the database answers';

    public function handle(): int
    {
        DB::select('select 1');

        return 0;
    }
}
