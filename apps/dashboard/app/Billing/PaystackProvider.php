<?php

namespace App\Billing;

use App\Models\Account;
use App\Models\Payment;
use App\Models\Plan;
use App\Support\Crypto;

class PaystackProvider implements PaymentProvider
{
    public function __construct(private ProviderHttp $http)
    {
    }

    public function name(): string
    {
        return 'paystack';
    }

    public function startCheckout(Account $account, Plan $plan, int $months, Payment $payment): CheckoutSession
    {
        $owner = $account->users()->where('role', 'owner')->first();
        $response = $this->http->send('POST', 'https://api.paystack.co/transaction/initialize', [
            'Authorization' => 'Bearer '.$this->secret(),
            'Content-Type' => 'application/json',
        ], json_encode([
            'email' => $owner?->email,
            'amount' => $payment->amount_kobo,
            'currency' => 'NGN',
            'reference' => $payment->provider_reference,
            'callback_url' => rtrim((string) config('nche.dashboard_url'), '/').'/app/billing',
            'metadata' => ['plan' => $plan->code, 'months' => $months, 'account_id' => $account->id],
        ], JSON_UNESCAPED_SLASHES));
        $json = $response->json();
        $url = $json['data']['authorization_url'] ?? null;
        if ($response->status >= 400 || ! is_string($url)) {
            throw new \RuntimeException('Paystack did not start a checkout.');
        }

        return new CheckoutSession($url, $payment->provider_reference);
    }

    public function verifyPayment(string $reference): PaymentResult
    {
        $response = $this->http->send('GET', 'https://api.paystack.co/transaction/verify/'.rawurlencode($reference), [
            'Authorization' => 'Bearer '.$this->secret(),
        ], null);
        $data = $response->json()['data'] ?? [];
        $paid = ($data['status'] ?? '') === 'success';

        return new PaymentResult(
            $paid,
            (int) ($data['amount'] ?? 0),
            strtoupper((string) ($data['currency'] ?? 'NGN')),
            (string) ($data['reference'] ?? $reference),
            ['status' => $data['status'] ?? null, 'channel' => $data['channel'] ?? null],
        );
    }

    public function verifyWebhook(string $rawBody, array $headers, ?int $now = null): ?WebhookEvent
    {
        $now ??= time();
        $modern = $this->header($headers, 'paystack-signature');
        $legacy = $this->header($headers, 'x-paystack-signature');
        if ($modern !== null && str_contains($modern, 't=')) {
            if (! $this->validModern($modern, $rawBody, $now)) {
                return null;
            }
        } elseif ($legacy !== null) {
            $expected = hash_hmac('sha512', $rawBody, $this->secret());
            if (! Crypto::equals($expected, $legacy)) {
                return null;
            }
        } else {
            return null;
        }
        $json = json_decode($rawBody, true);
        if (! is_array($json)) {
            return null;
        }
        $data = is_array($json['data'] ?? null) ? $json['data'] : [];
        $reference = (string) ($data['reference'] ?? '');
        $event = (string) ($json['event'] ?? 'unknown');
        $eventId = isset($json['id']) ? (string) $json['id'] : ($reference !== '' ? $reference.':'.$event : hash('sha256', $rawBody));

        return new WebhookEvent(
            $eventId,
            $event,
            $reference,
            isset($data['amount']) ? (int) $data['amount'] : null,
            strtoupper((string) ($data['currency'] ?? 'NGN')),
            (string) ($data['status'] ?? ''),
        );
    }

    public function refund(Payment $payment, ?int $amountKobo = null): RefundResult
    {
        $body = ['transaction' => $payment->provider_reference];
        if ($amountKobo !== null) {
            $body['amount'] = $amountKobo;
        }
        $response = $this->http->send('POST', 'https://api.paystack.co/refund', [
            'Authorization' => 'Bearer '.$this->secret(),
            'Content-Type' => 'application/json',
        ], json_encode($body));

        return new RefundResult($response->status < 400 && ($response->json()['status'] ?? false) === true, $response->status < 400 ? 'Refund requested.' : 'Refund was not accepted.');
    }

    private function validModern(string $header, string $rawBody, int $now): bool
    {
        $timestamp = null;
        $signatures = [];
        foreach (explode(',', $header) as $part) {
            $part = trim($part);
            if (str_starts_with($part, 't=')) {
                $timestamp = (int) substr($part, 2);
            }
            if (str_starts_with($part, 'v1=')) {
                $value = substr($part, 3);
                $signatures[] = str_contains($value, ':') ? explode(':', $value, 2)[1] : $value;
            }
        }
        if ($timestamp === null || $signatures === [] || abs($now - $timestamp) > 300) {
            return false;
        }
        $secret = (string) config('nche.paystack.webhook_secret');
        if ($secret === '') {
            return false;
        }
        $expected = hash_hmac('sha512', $timestamp.'.'.$rawBody, $secret);
        foreach ($signatures as $signature) {
            if (Crypto::equals($expected, $signature)) {
                return true;
            }
        }

        return false;
    }

    private function secret(): string
    {
        $secret = (string) config('nche.paystack.secret');
        if ($secret === '') {
            throw new \RuntimeException('Paystack is not configured.');
        }

        return $secret;
    }

    /** @param array<string, mixed> $headers */
    private function header(array $headers, string $name): ?string
    {
        foreach ($headers as $key => $value) {
            if (strtolower((string) $key) !== $name) {
                continue;
            }
            if (is_array($value)) {
                return isset($value[0]) ? (string) $value[0] : null;
            }

            return (string) $value;
        }

        return null;
    }
}
