<?php

namespace App\Billing;

interface ProviderHttp
{
    /** @param array<string, string> $headers */
    public function send(string $method, string $url, array $headers, ?string $body): ProviderResponse;
}
