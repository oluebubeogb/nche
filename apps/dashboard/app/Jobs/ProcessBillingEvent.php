<?php

namespace App\Jobs;

use App\Billing\BillingManager;
use App\Models\Account;
use App\Models\BillingEvent;
use App\Models\Payment;
use App\Models\Subscription;
use App\Support\SitePublisher;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\DB;

class ProcessBillingEvent implements ShouldQueue
{
    use Queueable;

    public function __construct(public string $billingEventId)
    {
    }

    public function handle(BillingManager $billing): void
    {
        $event = BillingEvent::query()->find($this->billingEventId);
        if (! $event || $event->processed_at) {
            return;
        }
        $reference = (string) ($event->payload['reference'] ?? '');
        $payment = Payment::query()->where('provider', $event->provider)->where('provider_reference', $reference)->first();
        if (! $payment) {
            $event->update(['processed_at' => now(), 'status' => 'ignored']);

            return;
        }
        if (! in_array($event->type, ['charge.success', 'SUCCESSFUL_TRANSACTION'], true)) {
            $event->update(['processed_at' => now(), 'status' => 'ignored']);

            return;
        }
        $result = $billing->forPayment($payment)->verifyPayment($payment->provider_reference);
        if (! $result->paid) {
            $event->update(['processed_at' => now(), 'status' => 'unpaid']);

            return;
        }
        if ($result->amountKobo !== (int) $payment->amount_kobo || strtoupper($result->currency) !== strtoupper($payment->currency)) {
            $payment->update(['status' => 'mismatch', 'raw' => $result->safe]);
            $event->update(['processed_at' => now(), 'status' => 'mismatch']);

            return;
        }
        if ($payment->status === 'paid') {
            $event->update(['processed_at' => now(), 'status' => 'duplicate']);

            return;
        }
        DB::transaction(function () use ($payment, $result, $event): void {
            $payment->update(['status' => 'paid', 'paid_at' => now(), 'raw' => $result->safe]);
            $subscription = Subscription::query()->where('account_id', $payment->account_id)->first();
            $base = $subscription?->current_period_end && $subscription->current_period_end->isFuture()
                ? $subscription->current_period_end->copy()
                : now();
            $end = $base->addMonths((int) $payment->months);
            $grace = $end->copy()->addDays((int) config('nche.grace_days', 5));
            if ($subscription) {
                $subscription->update([
                    'plan_code' => $payment->plan_code,
                    'status' => 'active',
                    'current_period_end' => $end,
                    'grace_until' => $grace,
                    'reminder_7_at' => null,
                    'reminder_3_at' => null,
                    'reminder_1_at' => null,
                ]);
            }
            Account::query()->where('id', $payment->account_id)->update(['plan_code' => $payment->plan_code]);
            $event->update(['processed_at' => now(), 'status' => 'processed']);
        });
        SitePublisher::bumpAccount($payment->account_id);
    }
}
