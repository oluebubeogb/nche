<?php

namespace Nche\Guard;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class GuardMiddleware
{
    public function handle(Request $request, Closure $next): Response
    {
        $base = (string) env('NCHE_API_BASE_URL', '');
        $keyId = (string) env('GUARD_KEY_ID', '');
        $secret = (string) env('GUARD_SECRET', '');
        if ($base === '' || $keyId === '' || $secret === '') {
            return $next($request);
        }
        $path = '/'.ltrim($request->path(), '/');
        if (preg_match('/\.(css|js|png|jpe?g|gif|webp|svg|ico|woff2?)$/i', $path) && ! str_ends_with($path, '/c.js')) {
            return $next($request);
        }
        $client = new Client($base, $keyId, $secret, (int) env('GUARD_TIMEOUT_MS', 300));
        try {
            $loaded = $client->ruleset();
            $ruleset = $loaded['ruleset'] ?? null;
        } catch (\Throwable) {
            $ruleset = null;
        }
        if (! is_array($ruleset)) {
            // No ruleset yet: paths listed in GUARD_CLOSED_PATHS stay shut (lock/face pages fail closed).
            foreach (array_filter(array_map('trim', explode(',', (string) env('GUARD_CLOSED_PATHS', '')))) as $closed) {
                if ($path === $closed || str_starts_with($path, rtrim($closed, '/').'/')) {
                    return response(Renderer::notice('Request blocked', 'This request was not accepted.'), 403)->withHeaders($this->headers([]));
                }
            }

            return $next($request);
        }
        $kit = new GateKit($client, $secret, $request->isSecure() || ! app()->environment('local'));
        $gateReq = [
            'method' => $request->method(), 'path' => $path, 'query' => $request->query(), 'ip' => (string) $request->ip(),
            'headers' => array_map(fn ($v) => (string) ($v[0] ?? ''), $request->headers->all()), 'cookies' => $request->cookies->all(),
            'body' => $request->isJson() ? (array) $request->json()->all() : $request->request->all(),
            'nonce' => $request->attributes->get('csp_nonce'),
        ];
        $prefix = '/'.($ruleset['ui_prefix'] ?? '_s');
        if ($path === $prefix || str_starts_with($path, $prefix.'/')) {
            $handled = $kit->route($ruleset, $gateReq);

            return $handled ? $this->toResponse($handled) : $next($request);
        }
        if ($linked = $kit->link($ruleset, $gateReq)) {
            return $this->toResponse($linked);
        }
        $extras = $kit->context($ruleset, $gateReq);
        $result = Engine::evaluate($ruleset, [
            'ip' => (string) $request->ip(),
            'path' => $path,
            'headers' => ['user-agent' => (string) $request->userAgent()],
            'country' => (string) $request->headers->get('CF-IPCountry', ''),
            'grants' => $extras['grants'],
            'trusted' => $extras['trusted'],
            'device_token' => $extras['device_token'],
        ]);
        $decision = $result['decision'];
        if (($result['remote'] ?? false) && $decision === null) {
            try {
                $decision = $client->decide(array_filter([
                    'ip' => (string) $request->ip(),
                    'method' => $request->method(),
                    'path' => $path,
                    'headers' => ['user-agent' => (string) $request->userAgent(), 'accept-language' => (string) $request->headers->get('Accept-Language', '')],
                    'device_token' => $extras['device_token'],
                    'grants' => $extras['grants'] ?: null,
                    'trusted' => $extras['trusted'] ?: null,
                ], fn ($v) => $v !== null));
            } catch (\Throwable) {
                if (($ruleset['fail_mode'] ?? 'open') === 'closed') {
                    $decision = ['decision' => 'block', 'status' => 403, 'reason' => 'fail_closed'];
                } else {
                    return $next($request);
                }
            }
        }
        if (! is_array($decision) || ($decision['decision'] ?? 'allow') === 'allow') {
            $response = $next($request);
            foreach ($extras['set_cookies'] as $cookie) {
                $response->headers->set('Set-Cookie', $cookie, false);
            }

            return $response;
        }
        if ($rendered = $kit->render($ruleset, $gateReq, $decision, $extras['set_cookies'])) {
            return $this->toResponse($rendered);
        }
        $messages = $ruleset['messages']['en'] ?? [];
        $throttle = ($decision['decision'] ?? '') === 'throttle';
        $fragment = Renderer::notice(
            $messages[$throttle ? 'throttle.title' : 'block.title'] ?? ($throttle ? 'Slow down' : 'Request blocked'),
            $messages[$throttle ? 'throttle.body' : 'block.body'] ?? ($throttle ? 'Too many requests. Try again in {retry_after} seconds.' : 'This request was not accepted.'),
            $throttle ? 'throttle' : 'block',
            (int) ($decision['retry_after_s'] ?? 0),
        );
        $layout = (string) env('GUARD_LAYOUT', '');
        if ($layout !== '' && view()->exists($layout)) {
            return response()->view('guard::frame', [
                'layout' => $layout,
                'section' => (string) env('GUARD_SECTION', 'content'),
                'fragment' => $fragment,
            ], (int) ($decision['status'] ?? 403))->withHeaders($this->headers($decision));
        }

        return response('<!DOCTYPE html><html><body>'.$fragment.'</body></html>', (int) ($decision['status'] ?? 403))
            ->withHeaders($this->headers($decision));
    }

    private function toResponse(array $out): Response
    {
        $response = response($out['body'], $out['status'])->withHeaders($out['headers']);
        foreach ($out['cookies'] as $cookie) {
            $response->headers->set('Set-Cookie', $cookie, false);
        }

        return $response;
    }

    private function headers(array $decision): array
    {
        $headers = ['Cache-Control' => 'private, no-store', 'X-Robots-Tag' => 'noindex, nofollow'];
        if (! empty($decision['retry_after_s'])) {
            $headers['Retry-After'] = (string) $decision['retry_after_s'];
        }

        return $headers;
    }
}
