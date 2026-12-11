<?php

namespace Tests\Unit;

use App\Support\Crypto;
use PHPUnit\Framework\TestCase;

class ExampleTest extends TestCase
{
    public function test_hkdf_matches_the_shared_vector(): void
    {
        $master = str_repeat(chr(1), 32);
        $key = hash_hkdf('sha256', $master, 32, 'api_secret', 'k1');
        $this->assertSame('9e7d2ab2437c55d9db40de2d5780c7cff8203c0d823a40d8b86a4180161a7e37', bin2hex($key));
        $this->assertTrue(method_exists(Crypto::class, 'encrypt'));
    }
}
