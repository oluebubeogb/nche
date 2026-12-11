<?php

namespace Tests\Feature;

use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ExampleTest extends TestCase
{
    use RefreshDatabase;

    public function test_the_application_returns_a_successful_response(): void
    {
        $this->seed(DatabaseSeeder::class);
        $this->get('/')->assertOk();
    }

    public function test_the_landing_page_renders_the_product_story(): void
    {
        $this->seed(DatabaseSeeder::class);

        $response = $this->get('/');

        $response->assertOk();
        $response->assertSee('watchman', false);
        $response->assertSee('AI-bot blocking', false);
        $response->assertSee('Face gate', false);
        $response->assertSee('Multi-key lock', false);
        $response->assertSee('Install the SDK', false);
        $response->assertSee('/login', false);
        $response->assertSee('/register', false);
        $response->assertSee('Starter', false);
        $response->assertSee('750000', false);
    }
}
