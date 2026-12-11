<?php

namespace App\Http\Controllers;

use App\Models\DecisionEvent;
use App\Models\Plan;
use App\Models\Site;
use App\Models\UsageCounter;
use App\Support\NoticeHtml;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Inertia\Inertia;

class PageController extends Controller
{
    public function home()
    {
        return Inertia::render('Welcome', [
            'plans' => Plan::query()->orderBy('price_kobo_monthly')->get(),
            'tagline' => 'Nche means watchman in Igbo.',
            'loginUrl' => '/login',
            'registerUrl' => '/register',
            'features' => [
                ['title' => 'AI-bot blocking', 'icon' => 'Bot', 'body' => 'Known crawlers and headless browsers are turned away. Verified search engines still get through.', 'soon' => false],
                ['title' => 'Invisible captcha', 'icon' => 'Puzzle', 'body' => 'Proof-of-work in a Web Worker first, a simple accessible puzzle only when the risk is high. Honeypots rotate per site.', 'soon' => false],
                ['title' => 'Same-URL decoy', 'icon' => 'EyeOff', 'body' => 'Visitors outside your allow-list see a harmless page at the same address. No redirect, never indexed.', 'soon' => false],
                ['title' => 'Multi-key lock', 'icon' => 'Lock', 'body' => 'Two or more quiet authenticator codes, two rounds, no hints, silent lockout and a duress code.', 'soon' => false],
                ['title' => 'Face gate', 'icon' => 'ScanFace', 'body' => 'A consent-based face check for small enrolled lists, with encrypted templates and no stored photos.', 'soon' => false],
                ['title' => 'Proxy mode', 'icon' => 'Server', 'body' => 'Point a CNAME at the edge and get TLS, decisions and your own look without touching your server.', 'soon' => false],
                ['title' => 'Rate limits and login guard', 'icon' => 'Gauge', 'body' => 'A calm throttle on a busy page and lockouts on the attempt, not the whole website.', 'soon' => false],
                ['title' => 'White-label pages', 'icon' => 'Palette', 'body' => 'Every visitor screen inherits the host fonts, colours, classes and layout. Your domain only.', 'soon' => false],
                ['title' => 'Alerts and audit', 'icon' => 'Bell', 'body' => 'Email alerts for lockouts, new devices, duress and panic, plus a full audit log with CSV export.', 'soon' => false],
            ],
            'steps' => [
                ['title' => 'Install the SDK', 'body' => 'Drop the middleware into Node, Laravel, or Next.js. Most checks stay on your server.'],
                ['title' => 'Set the rules', 'body' => 'Start from a template, or write a path, an IP, or a country of your own.'],
                ['title' => 'Watch the live logs', 'body' => 'See what was allowed, blocked, or slowed, and change a rule in one click.'],
            ],
            'faqs' => [
                ['q' => 'Will my visitors see Nche?', 'a' => 'On your site, no. Challenges render in your layout, on your domain, with your words.'],
                ['q' => 'What if the API is unreachable?', 'a' => 'The default is fail-open, so your site stays up. Gated areas can fail closed instead.'],
                ['q' => 'How is billing charged?', 'a' => 'Plans are prepaid in naira for 1, 3, or 12 months. A year costs the same as ten months. After expiry there is a short grace period, then the account returns to Free.'],
                ['q' => 'Does this stop a huge traffic flood?', 'a' => 'Nche is application-layer protection. It is not a volumetric DDoS absorber. Your own dashboard and API sit behind Cloudflare.'],
            ],
            'snippets' => [
                ['id' => 'node', 'label' => 'Node', 'code' => "import { createMiddleware } from '@nche/sdk-node'\n\napp.use(createMiddleware({\n  baseUrl: process.env.NCHE_API_BASE_URL,\n  keyId: process.env.GUARD_KEY_ID,\n  secret: process.env.GUARD_SECRET,\n  layout: (html) => yourLayout(html),\n}))"],
                ['id' => 'laravel', 'label' => 'Laravel', 'code' => "// bootstrap/app.php\n\$middleware->appendToGroup('web', \\Nche\\Guard\\GuardMiddleware::class);\n\n// .env\nNCHE_API_BASE_URL=\nGUARD_KEY_ID=\nGUARD_SECRET=\nGUARD_LAYOUT=layouts.app"],
                ['id' => 'next', 'label' => 'Next.js', 'code' => "import { decideNext } from '@nche/sdk-next'\n\nexport async function middleware(request) {\n  const result = await decideNext(request, {\n    baseUrl: process.env.NCHE_API_BASE_URL,\n    keyId: process.env.GUARD_KEY_ID,\n    secret: process.env.GUARD_SECRET,\n  })\n  if (result.action === 'next') return NextResponse.next()\n}"],
            ],
        ]);
    }

    public function dashboard(Request $request)
    {
        $account = $request->user()->account;
        $siteIds = Site::query()->where('account_id', $account->id)->pluck('id');
        $period = now()->format('Y-m');
        $used = (int) UsageCounter::query()->whereIn('site_id', $siteIds)->where('period', $period)->sum('decisions');
        $recent = DecisionEvent::query()->whereIn('site_id', $siteIds)->orderByDesc('ts')->limit(8)->get();
        $blocks = DecisionEvent::query()->whereIn('site_id', $siteIds)->where('decision', 'block')->where('ts', '>=', now()->subDay())->count();

        return Inertia::render('Dashboard', [
            'account' => $account,
            'plan' => Plan::query()->find($account->plan_code),
            'sites' => $siteIds->count(),
            'used' => $used,
            'blocks' => $blocks,
            'recent' => $recent,
        ]);
    }

    public function docs(string $page = 'start')
    {
        $pages = [
            'start' => ['title' => 'Quick start', 'body' => $this->startDoc()],
            'express' => ['title' => 'Express', 'body' => 'Install @nche/sdk-node. Pass NCHE_API_BASE_URL, the key id, and the secret shown once in the dashboard. Wrap blocked responses in your own layout callback. Static files are skipped. If the API times out, the default fail mode allows the request.'],
            'laravel' => ['title' => 'Laravel', 'body' => 'Require nche/sdk-laravel and append GuardMiddleware to the web group. Set GUARD_LAYOUT to your existing layout view. The package renders the fragment inside that layout, on your domain, under the site prefix.'],
            'next' => ['title' => 'Next.js', 'body' => 'Call decideNext from middleware.ts. On a block it rewrites to a route inside your app, default /_s/hold, and your root layout renders the fragment. The browser never calls the decision API.'],
            'snippet' => ['title' => 'Plain snippet', 'body' => 'The snippet can hide a page when the browser announces a known crawler. It is not a security boundary: the real response is already in the browser. Use a server SDK, or proxy mode in a later phase, for anything you must keep private.'],
            'trouble' => ['title' => 'Troubleshooting', 'body' => 'A 401 means the signature, timestamp, or key id does not match. Clocks must be within 300 seconds. A 402 means the account passed its hard ceiling and the SDK should fail open. If the site stays slow, the circuit breaker opens for 15 seconds after 5 failed calls.'],
        ];
        abort_unless(isset($pages[$page]), 404);

        return Inertia::render('Docs/Show', $pages[$page]);
    }

    public function legal(string $page)
    {
        $pages = [
            'terms' => ['title' => 'Terms of service', 'body' => $this->terms()],
            'privacy' => ['title' => 'Privacy policy', 'body' => $this->privacy()],
            'aup' => ['title' => 'Acceptable use', 'body' => $this->aup()],
        ];
        abort_unless(isset($pages[$page]), 404);

        return Inertia::render('Legal/Show', $pages[$page]);
    }

    public function demoBlock()
    {
        abort_unless(config('nche.demo') || app()->environment('local'), 404);
        $fragment = NoticeHtml::render('This page is not available', 'The request was turned away. You can try again later.', 'block');

        return response()->view('demo.block', ['fragment' => $fragment])->header('Cache-Control', 'private, no-store');
    }

    public function health()
    {
        return response()->json(['ok' => true]);
    }

    public function ready()
    {
        try {
            DB::select('select 1');
        } catch (\Throwable) {
            return response()->json(['ok' => false], 503);
        }

        return response()->json(['ok' => true]);
    }

    private function startDoc(): string
    {
        return 'Create a site, turn on a template such as Block AI crawlers, and copy the secret key once. Set NCHE_API_BASE_URL on the client server to the API host from your environment. Most requests are decided from the cached ruleset. Rate limits and login protection call the API with a 300 ms timeout and fail open unless you choose closed.';
    }

    private function terms(): string
    {
        return 'These terms are a draft for Oluebube Ogbonnaya to have a Nigerian lawyer review before any paying client is accepted. Nche provides application-layer request checks. It does not absorb volumetric denial-of-service attacks and it does not promise to recognise every automated visitor. Plans are prepaid for 1, 3, or 12 months. Twelve months are billed as ten, which is two months included. After the period ends there is a 5 day grace, then the account returns to Free. Fail-open is the default: if the API cannot be reached, the client site stays up. Fail-closed is available per site. Fees charged by Paystack or Monnify are their own. Liability is limited to the amount paid for the current period. Either side may suspend an account that breaks the acceptable-use rules.';
    }

    private function privacy(): string
    {
        return 'This draft must be reviewed by a Nigerian data-protection lawyer before launch. Nche stores account names, email addresses, password hashes (Argon2id), encrypted API secrets, and billing references. Request logs store a truncated IP, an HMAC of the full IP, the path without a query string, and a short reason code. The full IP on a block or throttle is cleared after 7 days. Nche does not store request bodies, raw login names, or card numbers. Sub-processors for this phase are the host you choose, Cloudflare in front of the Nche hosts, and Paystack or Monnify when you pay. Face data is not collected in this phase. To ask for access or deletion, write to the address in the mail settings.';
    }

    private function aup(): string
    {
        return 'Do not use Nche to host or hide phishing, malware, illegal content, harassment, or impersonation. Do not use a future proxy mode to conceal an unlawful site. Do not enrol faces without the person\'s own consent. Do not send decoys that imitate a bank, a brand, or a login page. Nche may suspend an account and will keep an audit log of dashboard actions. Report abuse to the mailbox configured as MAIL_FROM_ADDRESS.';
    }
}
