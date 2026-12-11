<?php

namespace Tests\Unit;

use Nche\Guard\Engine;
use Nche\Guard\Renderer;
use PHPUnit\Framework\TestCase;

class GuardSdkTest extends TestCase
{
    public function test_local_rules_match_the_decision_engine(): void
    {
        require_once dirname(__DIR__, 4).'/packages/sdk-laravel/src/Engine.php';
        require_once dirname(__DIR__, 4).'/packages/sdk-laravel/src/Renderer.php';
        $ruleset = [
            'panic' => false,
            'rules' => [[
                'id' => 'rul_ip', 'type' => 'ip', 'scope' => '/admin/*', 'action' => 'block', 'priority' => 10, 'enabled' => true,
                'config' => ['values' => ['203.0.113.8', '198.51.100.0/24']],
            ], [
                'id' => 'rul_ua', 'type' => 'ua', 'scope' => 'site', 'action' => 'block', 'priority' => 20, 'enabled' => true,
                'config' => ['categories' => ['ai_crawler', 'headless']],
            ]],
            'bots' => [
                ['name' => 'GPTBot', 'category' => 'ai_crawler', 'ua_pattern' => 'GPTBot', 'verify_method' => 'none'],
                ['name' => 'Googlebot', 'category' => 'search_good', 'ua_pattern' => 'Googlebot', 'verify_method' => 'rdns'],
            ],
        ];
        $blocked = Engine::evaluate($ruleset, ['ip' => '198.51.100.9', 'path' => '/admin', 'headers' => ['user-agent' => 'Mozilla/5.0']]);
        $this->assertSame('ip_block', $blocked['decision']['reason']);
        $gpt = Engine::evaluate($ruleset, ['ip' => '1.1.1.1', 'path' => '/pricing', 'headers' => ['user-agent' => 'GPTBot/1.1']]);
        $this->assertSame('ai_crawler', $gpt['decision']['reason']);
        $google = Engine::evaluate($ruleset, ['ip' => '1.1.1.1', 'path' => '/', 'headers' => ['user-agent' => 'Googlebot/2.1']]);
        $this->assertTrue($google['remote']);
        $this->assertNull($google['decision']);
        $html = Renderer::notice('Request blocked', 'This request was not accepted.');
        $this->assertStringContainsString('font:inherit', $html);
        $this->assertDoesNotMatchRegularExpression('/nche/i', $html);
    }
}
