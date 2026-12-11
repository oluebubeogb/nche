<?php

namespace App\Support;

interface TxtResolver
{
    /** @return array<int, string> */
    public function txt(string $name): array;
}
