<?php

namespace Database\Seeders;

use App\Models\BotSignature;
use App\Models\Plan;
use Illuminate\Database\Seeder;

class DatabaseSeeder extends Seeder
{
    public function run(): void
    {
        foreach (config('nche.plans') as $code => $plan) {
            Plan::query()->updateOrCreate(['code' => $code], [
                'name' => $plan['name'],
                'price_kobo_monthly' => $plan['price_kobo_monthly'],
                'limits' => $plan['limits'],
                'checkout_enabled' => $plan['checkout'],
            ]);
        }

        $bots = [
            ['GPTBot', 'ai_crawler', 'GPTBot', 'none'],
            ['ChatGPT-User', 'ai_crawler', 'ChatGPT-User', 'none'],
            ['OAI-SearchBot', 'ai_crawler', 'OAI-SearchBot', 'none'],
            ['ClaudeBot', 'ai_crawler', 'ClaudeBot', 'none'],
            ['Claude-User', 'ai_agent', 'Claude-User', 'none'],
            ['anthropic-ai', 'ai_crawler', 'anthropic-ai', 'none'],
            ['CCBot', 'ai_crawler', 'CCBot', 'none'],
            ['PerplexityBot', 'ai_crawler', 'PerplexityBot', 'none'],
            ['Bytespider', 'ai_crawler', 'Bytespider', 'none'],
            ['Amazonbot', 'ai_crawler', 'Amazonbot', 'none'],
            ['Google-Extended', 'ai_crawler', 'Google-Extended', 'none'],
            ['Applebot-Extended', 'ai_crawler', 'Applebot-Extended', 'none'],
            ['Meta-ExternalAgent', 'ai_crawler', 'Meta-ExternalAgent', 'none'],
            ['Diffbot', 'scraper', 'Diffbot', 'none'],
            ['ImagesiftBot', 'scraper', 'ImagesiftBot', 'none'],
            ['HeadlessChrome', 'headless', 'HeadlessChrome', 'none'],
            ['Puppeteer', 'headless', 'Puppeteer', 'none'],
            ['Playwright', 'headless', 'Playwright', 'none'],
            ['PhantomJS', 'headless', 'PhantomJS', 'none'],
            ['curl', 'scraper', 'curl/', 'none'],
            ['wget', 'scraper', 'wget/', 'none'],
            ['python-requests', 'scraper', 'python-requests', 'none'],
            ['Scrapy', 'scraper', 'Scrapy', 'none'],
            ['Go-http-client', 'scraper', 'Go-http-client', 'none'],
            ['Googlebot', 'search_good', 'Googlebot', 'rdns'],
            ['Bingbot', 'search_good', 'bingbot', 'rdns'],
            ['DuckDuckBot', 'search_good', 'DuckDuckBot', 'ua_only'],
            ['Applebot', 'search_good', 'Applebot', 'rdns'],
        ];
        foreach ($bots as [$name, $category, $pattern, $verify]) {
            BotSignature::query()->updateOrCreate(['name' => $name], [
                'category' => $category,
                'ua_pattern' => $pattern,
                'verify_method' => $verify,
                'ip_ranges' => [],
            ]);
        }
    }
}
