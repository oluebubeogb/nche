<?php

namespace Nche\Guard;

class Client
{
    public function __construct(
        private string $baseUrl,
        private string $keyId,
        private string $secret,
        private int $timeoutMs = 300,
    ) {
    }

    public function decide(array $body): array
    {
        $json = json_encode($body, JSON_UNESCAPED_SLASHES);
        $response = $this->send('POST', '/v1/decide', $json, $this->timeoutMs);
        $parsed = json_decode($response['body'], true);
        if (($response['status'] ?? 0) === 402 || (($parsed['error']['code'] ?? '') === 'plan_ceiling')) {
            throw new \RuntimeException('plan_ceiling');
        }
        if (($response['status'] ?? 500) >= 400 || ! is_array($parsed) || ! isset($parsed['decision'])) {
            throw new \RuntimeException('decide_failed');
        }

        return $parsed;
    }

    public function ruleset(?string $etag = null): array
    {
        $response = $this->send('GET', '/v1/ruleset', '', 2000, $etag ? ['If-None-Match: '.$etag] : []);
        if (($response['status'] ?? 0) === 304) {
            return ['not_modified' => true];
        }
        $parsed = json_decode($response['body'], true);
        if (! is_array($parsed)) {
            throw new \RuntimeException('ruleset_failed');
        }

        return ['not_modified' => false, 'ruleset' => $parsed, 'etag' => $response['etag'] ?? null];
    }

    /** Signed JSON POST for the same-origin gate handlers. Returns [status, json|null]. */
    public function call(string $path, array $body, int $timeoutMs = 6000): array
    {
        $response = $this->send('POST', $path, (string) json_encode($body, JSON_UNESCAPED_SLASHES), $timeoutMs);
        $parsed = json_decode((string) ($response['body'] ?? ''), true);

        return ['status' => (int) ($response['status'] ?? 0), 'json' => is_array($parsed) ? $parsed : null];
    }

    private function send(string $method, string $path, string $body, int $timeoutMs, array $extra = []): array
    {
        $timestamp = time();
        $payload = $timestamp.'.'.strtoupper($method).'.'.$path.'.'.hash('sha256', $body);
        $signature = hash_hmac('sha256', $payload, $this->secret);
        $headers = array_merge([
            'Content-Type: application/json',
            'X-Key-Id: '.$this->keyId,
            'X-Timestamp: '.$timestamp,
            'X-Signature: '.$signature,
        ], $extra);
        $handle = curl_init(rtrim($this->baseUrl, '/').$path);
        curl_setopt_array($handle, [
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_POSTFIELDS => $method === 'GET' ? null : $body,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HEADER => true,
            CURLOPT_TIMEOUT_MS => max(1, $timeoutMs),
        ]);
        $raw = curl_exec($handle);
        if ($raw === false) {
            throw new \RuntimeException('transport');
        }
        $status = (int) curl_getinfo($handle, CURLINFO_RESPONSE_CODE);
        $headerSize = (int) curl_getinfo($handle, CURLINFO_HEADER_SIZE);
        curl_close($handle);
        $header = substr($raw, 0, $headerSize);
        preg_match('/etag:\s*(.+)/i', $header, $match);

        return ['status' => $status, 'body' => substr($raw, $headerSize), 'etag' => isset($match[1]) ? trim($match[1]) : null];
    }
}
