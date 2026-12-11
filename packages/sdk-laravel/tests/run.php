<?php
// Framework-free tests for the Laravel SDK gate kit. Run: php packages/sdk-laravel/tests/run.php
require __DIR__.'/../src/Grants.php';
require __DIR__.'/../src/GatePages.php';
require __DIR__.'/../src/GateKit.php';
require __DIR__.'/../src/Engine.php';

use Nche\Guard\{Engine, GateKit, GatePages, Grants};

$pass = 0; $fail = 0;
function check(string $name, bool $ok): void { global $pass, $fail; $ok ? $pass++ : $fail++; echo ($ok ? 'PASS  ' : 'FAIL  ').$name."\n"; }

$secret = 'sk_live_php';
$rs = ['site_id' => 'site_p', 'ui_prefix' => '_s', 'cookie_name' => 'wk', 'class_prefix' => 'acme', 'grant_epoch' => 2, 'honeypot' => ['website'], 'trusted_devices' => [],
    'ui_classes' => ['card' => 'card nche-bad'], 'messages' => ['en' => []], 'decoy' => ['html' => '<h1>Soon</h1><script>x</script>', 'title' => 'Soon'],
    'rules' => [['id' => 'rul_lock', 'type' => 'lock', 'scope' => '/vault*', 'action' => 'challenge', 'priority' => 1, 'enabled' => true, 'config' => ['boxes' => 3]]]];
$key = Grants::key($secret, 'site_p');
$dev = 'php-device-token-abcdef';
$seal = fn (string $g, ?string $d = null, int $ep = 2) => Grants::seal($key, ['s' => 'site_p', 'k' => 'k', 'm' => 'ok', 'g' => $g, 'sc' => '/vault*', 'd' => $d, 'e' => time() + 600, 'ep' => $ep]);

// Cross-language vector from Node (argv[1]) when the Node test runs this script.
if (($argv[1] ?? '') === '--open') {
    $g = Grants::open(Grants::key($argv[2], $argv[3]), $argv[4], $argv[3], (int) floor(microtime(true) * 1000), (int) $argv[5], $argv[6] ?? null);
    echo json_encode($g); exit(0);
}
if (($argv[1] ?? '') === '--seal') {
    echo Grants::seal(Grants::key($argv[2], $argv[3]), json_decode($argv[4], true)); exit(0);
}

$g = Grants::open($key, $seal('lock', Grants::deviceHash($dev)), 'site_p', time() * 1000, 2, $dev);
check('grant round-trips and is bound to the device', ($g['g'] ?? null) === 'lock');
check('grant refuses another device', Grants::open($key, $seal('lock', Grants::deviceHash($dev)), 'site_p', time() * 1000, 2, 'other-device-xxxxxxxx') === null);
check('grant refuses an old epoch (panic)', Grants::open($key, $seal('lock', null, 1), 'site_p', time() * 1000, 2) === null);
check('grant refuses tampering', Grants::open($key, substr($seal('lock'), 0, -2).'AA', 'site_p', time() * 1000, 2) === null);

$client = new class {
    public array $calls = [];
    public array $replies = [];
    public function call(string $path, array $body): array { $this->calls[] = [$path, $body]; return ['status' => 200, 'json' => array_shift($this->replies) ?? []]; }
};
$kit = new GateKit($client, $secret);
$req = fn (array $over = []) => array_merge(['method' => 'GET', 'path' => '/', 'query' => [], 'ip' => '1.2.3.4', 'headers' => ['host' => 'shop.test', 'user-agent' => 'Mozilla'], 'cookies' => [], 'body' => []], $over);

$ctx = $kit->context($rs, $req());
check('first visit issues an HttpOnly Secure device cookie', count($ctx['set_cookies']) === 1 && str_contains($ctx['set_cookies'][0], 'HttpOnly; SameSite=Lax; Secure'));
$ctx = $kit->context($rs, $req(['cookies' => ['wk_d' => $dev, 'wk_g' => $seal('lock', Grants::deviceHash($dev)).'~'.$seal('captcha', null, 1)]]));
check('context opens only current grants', $ctx['grants'] === [['m' => 'ok', 'g' => 'lock', 'sc' => '/vault*']]);

$page = $kit->render($rs, $req(['path' => '/vault/x']), ['decision' => 'challenge', 'gate' => 'lock', 'rule_id' => 'rul_lock']);
check('lock page: 403, 3 boxes, no-JS form, owner classes kept, branded class dropped', $page['status'] === 403 && substr_count($page['body'], 'name="codes[]"') === 3 && str_contains($page['body'], 'class="acme-card acme-gate card"') && ! str_contains($page['body'], 'nche-bad'));
$decoy = $kit->render($rs, $req(), ['decision' => 'decoy']);
check('decoy is a 200 without scripts', $decoy['status'] === 200 && str_contains($decoy['body'], 'Soon') && ! str_contains($decoy['body'], '<script'));

$client->replies = [['next' => 2, 'state' => 'st'], ['next' => 'open', 'grant' => $seal('lock', Grants::deviceHash($dev)), 'grant_ttl_s' => 600]];
$r1 = $kit->route($rs, $req(['method' => 'POST', 'path' => '/_s/lock', 'cookies' => ['wk_d' => $dev], 'body' => ['codes' => ['1', '2', '3'], 'rule' => 'rul_lock', 'round' => '1', 'r' => '/vault/x']]));
check('lock round 1 returns round 2 with state', $r1['status'] === 403 && str_contains($r1['body'], 'name="state" value="st"'));
$r2 = $kit->route($rs, $req(['method' => 'POST', 'path' => '/_s/lock', 'cookies' => ['wk_d' => $dev], 'body' => ['codes' => ['4', '5', '6'], 'rule' => 'rul_lock', 'round' => '2', 'state' => 'st', 'r' => '//evil']]));
check('lock open redirects to a safe path with a grant cookie', $r2['status'] === 303 && $r2['headers']['Location'] === '/' && str_starts_with($r2['cookies'][0], 'wk_g='));
$n = count($client->calls);
$kit->route($rs, $req(['method' => 'POST', 'path' => '/_s/lock', 'body' => ['codes' => ['1', '2', '3'], 'rule' => 'rul_lock', 'round' => '1', 'website' => 'spam']]));
check('honeypot never reaches the API', count($client->calls) === $n);
$x = $kit->route($rs, $req(['method' => 'POST', 'path' => '/_s/captcha/challenge', 'headers' => ['host' => 'shop.test', 'origin' => 'https://evil.test']]));
check('cross-origin POST refused', $x['status'] === 403);
$client->replies = [['ok' => true, 'pass' => 'p', 'grant' => $seal('captcha'), 'grant_ttl_s' => 1800]];
$v = $kit->route($rs, $req(['method' => 'POST', 'path' => '/_s/captcha/verify', 'body' => ['token' => 't', 'nonce' => 'n']]));
check('captcha verify keeps the grant out of the JSON', json_decode($v['body'], true) === ['ok' => true, 'pass' => 'p'] && (bool) array_filter($v['cookies'], fn ($c) => str_starts_with($c, 'wk_g=')));
$client->replies = [['ok' => true, 'grant' => $seal('link'), 'grant_ttl_s' => 600]];
$l = $kit->link($rs, $req(['path' => '/vault', 'query' => ['k' => 'abcdefghijklmnopqrstuvwx', 'tab' => '2']]));
check('link redeems and strips the token', $l['status'] === 303 && $l['headers']['Location'] === '/vault?tab=2');
$js = $kit->route($rs, $req(['path' => '/_s/c.js']));
check('client script is served same-origin', str_starts_with($js['headers']['Content-Type'], 'text/javascript'));
check('client script and locales match packages/ui', file_get_contents(__DIR__.'/../resources/c.js') === file_get_contents(__DIR__.'/../../ui/assets/c.js'));

$all = [GatePages::captcha('_s', '/', null, []), GatePages::face('_s', '/', 'r', []), GatePages::enrol('_s', 'i', 'v1', []), $page['body'], $js['body']];
foreach (array_keys(GatePages::locales()) as $loc) { $all[] = GatePages::captcha('_s', '/', null, ['locale' => $loc]); }
check('no product name on any visitor page (all locales)', ! preg_grep('/nche|powered by|watchman/i', $all));
check('French via Accept-Language', str_contains(GatePages::lock('_s', '/', 'r', 2, 1, null, false, null, ['accept_language' => 'fr-FR']), 'Déverrouiller'));

$ev = Engine::evaluate($rs, ['ip' => '1.1.1.1', 'path' => '/vault/x', 'headers' => []]);
check('PHP engine sends gate paths to the API', $ev['remote'] === true && $ev['decision'] === null);

echo "\n$pass passed, $fail failed\n";
exit($fail ? 1 : 0);
