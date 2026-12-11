<?php

namespace App\Billing;

use App\Models\Payment;

class BillingManager
{
    public function __construct(private ProviderHttp $http)
    {
    }

    public function current(): PaymentProvider
    {
        return $this->provider((string) config('nche.payment_provider', 'paystack'));
    }

    public function forPayment(Payment $payment): PaymentProvider
    {
        return $this->provider($payment->provider);
    }

    public function provider(string $name): PaymentProvider
    {
        return match ($name) {
            'monnify' => new MonnifyProvider($this->http),
            default => new PaystackProvider($this->http),
        };
    }

    public function configured(string $name): bool
    {
        if ($name === 'paystack') {
            return (string) config('nche.paystack.secret') !== '' || (string) config('nche.paystack.webhook_secret') !== '';
        }
        if ($name === 'monnify') {
            return (string) config('nche.monnify.secret') !== '';
        }

        return false;
    }
}
