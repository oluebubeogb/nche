<?php

namespace App\Support\Alerts;

use Illuminate\Support\Facades\Log;

/** Used until the owner picks a WhatsApp provider. Logs that a message would go out, without its text. */
class StubWhatsApp implements WhatsAppProvider
{
    public array $sent = [];

    public function send(string $to, string $text): bool
    {
        $this->sent[] = ['to' => $to, 'text' => $text];
        Log::info('whatsapp alert skipped: no provider configured');

        return false;
    }
}
