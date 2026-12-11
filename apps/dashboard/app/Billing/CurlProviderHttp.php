<?php

namespace App\Billing;

class CurlProviderHttp implements ProviderHttp
{
    public function send(string $method, string $url, array $headers, ?string $body): ProviderResponse
    {
        $handle = curl_init($url);
        $flat = [];
        foreach ($headers as $name => $value) {
            $flat[] = $name.': '.$value;
        }
        curl_setopt_array($handle, [
            CURLOPT_CUSTOMREQUEST => strtoupper($method),
            CURLOPT_HTTPHEADER => $flat,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 15,
            CURLOPT_POSTFIELDS => $body,
        ]);
        $response = curl_exec($handle);
        $status = (int) curl_getinfo($handle, CURLINFO_RESPONSE_CODE);
        curl_close($handle);
        if ($response === false) {
            return new ProviderResponse(0, '');
        }

        return new ProviderResponse($status, $response);
    }
}
