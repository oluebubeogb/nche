<?php

namespace App\Support\Alerts;

use App\Billing\ProviderHttp;

/** WhatsApp Business Cloud API. Business-initiated text needs an approved template in production; check Meta's current rules. */
class MetaCloudWhatsApp implements WhatsAppProvider
{
    public function __construct(private ProviderHttp $http, private string $token, private string $phoneId)
    {
    }

    public function send(string $to, string $text): bool
    {
        if ($this->token === '' || $this->phoneId === '') {
            return false;
        }
        $response = $this->http->send('POST', 'https://graph.facebook.com/v21.0/'.rawurlencode($this->phoneId).'/messages', [
            'Authorization' => 'Bearer '.$this->token,
            'Content-Type' => 'application/json',
        ], (string) json_encode([
            'messaging_product' => 'whatsapp',
            'to' => preg_replace('/\D+/', '', $to),
            'type' => 'text',
            'text' => ['body' => mb_substr($text, 0, 900)],
        ]));

        return $response->status >= 200 && $response->status < 300;
    }
}
