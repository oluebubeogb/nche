<?php

namespace App\Billing;

use App\Models\Account;
use App\Models\Payment;
use App\Models\Plan;
use App\Support\Crypto;

class MonnifyProvider implements PaymentProvider
{
    public function __construct(private ProviderHttp $http)
    {
    }

    public function name(): string
    {
        return 'monnify';
    }

    public function startCheckout(Account $account, Plan $plan, int $months, Payment $payment): CheckoutSession
    {
        $token = $this->token();
        $owner = $account->users()->where('role', 'owner')->first();
        $response = $this->http->send('POST', $this->base().'/api/v1/merchant/transactions/init-transaction', [
            'Authorization' => 'Bearer '.$token,
            'Content-Type' => 'application/json',
        ], json_encode([
            'amount' => number_format($payment->amount_kobo / 100, 2, '.', ''),
            'customerName' => $account->name,
            'customerEmail' => $owner?->email,
            'paymentReference' => $payment->provider_reference,
            'paymentDescription' => $plan->name.' for '.$months.' months',
            'currencyCode' => 'NGN',
            'contractCode' => (string) config('nche.monnify.contract_code'),
            'redirectUrl' => rtrim((string) config('nche.dashboard_url'), '/').'/app/billing',
            'paymentMethods' => ['CARD', 'ACCOUNT_TRANSFER'],
        ]));
        $body = $response->json()['responseBody'] ?? [];
        $url = $body['checkoutUrl'] ?? null;
        if ($response->status >= 400 || ! is_string($url)) {
            throw new \RuntimeException('Monnify did not start a checkout.');
        }

        return new CheckoutSession($url, $payment->provider_reference);
    }

    public function verifyPayment(string $reference): PaymentResult
    {
        $response = $this->http->send('GET', $this->base().'/api/v2/merchant/transactions/query?paymentReference='.rawurlencode($reference), [
            'Authorization' => 'Bearer '.$this->token(),
        ], null);
        $body = $response->json()['responseBody'] ?? [];
        $paid = strtoupper((string) ($body['paymentStatus'] ?? '')) === 'PAID';
        $amount = $body['amountPaid'] ?? $body['amount'] ?? 0;

        return new PaymentResult(
            $paid,
            Money::nairaToKobo(is_scalar($amount) ? (string) $amount : '0'),
            strtoupper((string) ($body['currency'] ?? $body['currencyCode'] ?? 'NGN')),
            (string) ($body['paymentReference'] ?? $reference),
            ['paymentStatus' => $body['paymentStatus'] ?? null],
        );
    }

    public function verifyWebhook(string $rawBody, array $headers, ?int $now = null): ?WebhookEvent
    {
        unset($now);
        $secret = (string) config('nche.monnify.secret');
        if ($secret === '') {
            return null;
        }
        $signature = null;
        foreach ($headers as $key => $value) {
            if (strtolower((string) $key) === 'monnify-signature') {
                $signature = is_array($value) ? (string) ($value[0] ?? '') : (string) $value;
            }
        }
        if ($signature === null || $signature === '') {
            return null;
        }
        $expected = hash_hmac('sha512', $rawBody, $secret);
        if (! Crypto::equals($expected, $signature)) {
            return null;
        }
        $json = json_decode($rawBody, true);
        if (! is_array($json)) {
            return null;
        }
        $data = is_array($json['eventData'] ?? null) ? $json['eventData'] : [];
        $reference = (string) ($data['paymentReference'] ?? $data['transactionReference'] ?? '');
        $amount = $data['amountPaid'] ?? $data['amount'] ?? null;

        return new WebhookEvent(
            (string) ($data['transactionReference'] ?? $reference),
            (string) ($json['eventType'] ?? 'unknown'),
            $reference,
            $amount === null ? null : Money::nairaToKobo(is_scalar($amount) ? (string) $amount : '0'),
            'NGN',
            (string) ($data['paymentStatus'] ?? ''),
        );
    }

    public function refund(Payment $payment, ?int $amountKobo = null): RefundResult
    {
        $payload = [
            'transactionReference' => $payment->raw['transactionReference'] ?? $payment->provider_reference,
            'refundAmount' => number_format(($amountKobo ?? $payment->amount_kobo) / 100, 2, '.', ''),
            'refundReference' => 'rfd_'.$payment->id,
            'customerNote' => 'Refund',
        ];
        $response = $this->http->send('POST', $this->base().'/api/v1/refunds/initiate', [
            'Authorization' => 'Bearer '.$this->token(),
            'Content-Type' => 'application/json',
        ], json_encode($payload));

        return new RefundResult($response->status < 400 && ($response->json()['requestSuccessful'] ?? false) === true, $response->status < 400 ? 'Refund requested.' : 'Refund was not accepted.');
    }

    private function token(): string
    {
        $key = (string) config('nche.monnify.api_key');
        $secret = (string) config('nche.monnify.secret');
        if ($key === '' || $secret === '') {
            throw new \RuntimeException('Monnify is not configured.');
        }
        $response = $this->http->send('POST', $this->base().'/api/v1/auth/login', [
            'Authorization' => 'Basic '.base64_encode($key.':'.$secret),
        ], null);
        $token = $response->json()['responseBody']['accessToken'] ?? null;
        if (! is_string($token) || $token === '') {
            throw new \RuntimeException('Monnify login failed.');
        }

        return $token;
    }

    private function base(): string
    {
        return rtrim((string) config('nche.monnify.base_url'), '/');
    }
}
