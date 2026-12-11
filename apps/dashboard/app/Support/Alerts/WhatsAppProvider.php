<?php

namespace App\Support\Alerts;

interface WhatsAppProvider
{
    public function send(string $to, string $text): bool;
}
