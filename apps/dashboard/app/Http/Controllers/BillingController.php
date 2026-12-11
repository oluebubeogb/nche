<?php

namespace App\Http\Controllers;

use App\Billing\BillingManager;
use App\Billing\Money;
use App\Jobs\ProcessBillingEvent;
use App\Models\BillingEvent;
use App\Models\Payment;
use App\Models\Plan;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Inertia\Inertia;

class BillingController extends Controller
{
    public function index(Request $request)
    {
        return Inertia::render('Billing/Index', [
            'plans' => Plan::query()->orderBy('price_kobo_monthly')->get(),
            'subscription' => $request->user()->account->subscription,
            'payments' => Payment::query()->where('account_id', $request->user()->account_id)->orderByDesc('created_at')->limit(30)->get(),
            'provider' => config('nche.payment_provider'),
        ]);
    }

    public function checkout(Request $request, BillingManager $billing)
    {
        $data = $request->validate([
            'plan' => ['required', 'in:starter,pro'],
            'months' => ['required', 'in:1,3,12'],
        ]);
        $plan = Plan::query()->where('code', $data['plan'])->where('checkout_enabled', true)->firstOrFail();
        $months = (int) $data['months'];
        $payment = Payment::query()->create([
            'account_id' => $request->user()->account_id,
            'provider' => $billing->current()->name(),
            'provider_reference' => 'pay_'.Str::ulid(),
            'amount_kobo' => Money::priceKobo($plan, $months),
            'currency' => 'NGN',
            'status' => 'pending',
            'months' => $months,
            'plan_code' => $plan->code,
        ]);
        try {
            $session = $billing->current()->startCheckout($request->user()->account, $plan, $months, $payment);
        } catch (\Throwable $e) {
            $payment->update(['status' => 'failed']);

            return back()->with('error', 'Checkout could not be started. Check the payment provider settings.');
        }

        return redirect()->away($session->redirectUrl);
    }

    public function paystack(Request $request, BillingManager $billing)
    {
        return $this->accept($request, $billing, 'paystack');
    }

    public function monnify(Request $request, BillingManager $billing)
    {
        return $this->accept($request, $billing, 'monnify');
    }

    private function accept(Request $request, BillingManager $billing, string $provider)
    {
        if (! $billing->configured($provider)) {
            return response('unconfigured', 503);
        }
        $raw = $request->getContent();
        $event = $billing->provider($provider)->verifyWebhook($raw, $request->headers->all());
        if (! $event) {
            return response('bad signature', 401);
        }
        try {
            $row = BillingEvent::query()->create([
                'provider' => $provider,
                'event_id' => $event->eventId,
                'type' => $event->type,
                'received_at' => now(),
                'status' => 'received',
                'payload' => [
                    'reference' => $event->reference,
                    'type' => $event->type,
                    'amount_kobo' => $event->amountKobo,
                    'currency' => $event->currency,
                    'status' => $event->status,
                ],
            ]);
        } catch (UniqueConstraintViolationException) {
            return response('ok', 200);
        }
        ProcessBillingEvent::dispatch($row->id);

        return response('ok', 200);
    }
}
