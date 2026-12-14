<?php
// First-party cPanel endpoint. The account service owns authentication and revocation.
declare(strict_types=1);
header('Cache-Control: no-store, private');
header('X-Content-Type-Options: nosniff');
header('Content-Type: application/json');
function reject_request(int $status, string $message): void {
    http_response_code($status);
    echo json_encode(['error' => ['message' => $message]]);
    exit;
}
const SESSION_COOKIE = '__Host-reach-session';
const DEVICE_COOKIE = '__Host-reach-device';
function device_id(string $token): string {
    return substr(hash('sha256', 'reach-browser-device:' . $token), 0, 32);
}
function session_cookies(string $token, int $until): void {
    $options = ['expires' => $until, 'path' => '/', 'secure' => true, 'samesite' => 'Lax'];
    setcookie(SESSION_COOKIE, $token, $options + ['httponly' => true]);
    setcookie(DEVICE_COOKIE, $token === '' ? '' : device_id($token), $options);
}
$path = $_GET['path'] ?? '';
$method = $_SERVER['REQUEST_METHOD'];
$routes = [
    'GET' => ['/v1/account', '/v1/account/api-keys', '/v1/models'],
    'POST' => ['/v1/auth/exchange', '/v1/auth/logout', '/v1/account/link-wallet',
               '/v1/account/api-keys', '/v1/account/api-keys/revoke', '/v1/billing/checkout', '/v1/chat/completions']
];
if (!in_array($path, $routes[$method] ?? [], true)) reject_request(404, 'Unknown account operation.');
// No CORS grant. Require a non-simple header even for reads and reject cross-origin requests.
$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
if (($_SERVER['HTTP_X_REACH_BROWSER'] ?? '') !== '1'
    || ($origin !== '' && $origin !== 'https://' . $_SERVER['HTTP_HOST'])
    || !in_array($_SERVER['HTTP_SEC_FETCH_SITE'] ?? 'same-origin', ['same-origin','none'], true)) {
    reject_request(403, 'Use the REACH website for this request.');
}
$exchange = $path === '/v1/auth/exchange';
$headers = ['Accept: application/json, text/event-stream'];
if (!$exchange) {
    $token = $_COOKIE[SESSION_COOKIE] ?? '';
    if (!preg_match('/^rch_session_[a-f0-9]{64}$/D', $token)
        || !hash_equals(device_id($token), $_SERVER['HTTP_X_REACH_DEVICE'] ?? '')) {
        reject_request(401, 'Sign in to your REACH account again.');
    }
    $headers[] = 'Authorization: Bearer ' . $token;
}
if (!function_exists('curl_init')) reject_request(503, 'The website account connection requires PHP cURL.');
$curl = curl_init('https://192-102-139-28.sslip.io' . $path);
if ($method === 'POST') {
    $body = file_get_contents('php://input', false, null, 0, 4194305);
    if ($body === false || strlen($body) > 4194304) reject_request(413, 'Request too large.');
    $headers[] = 'Content-Type: application/json';
    curl_setopt($curl, CURLOPT_POSTFIELDS, $body);
}
curl_setopt_array($curl, [CURLOPT_HTTPHEADER => $headers, CURLOPT_FOLLOWLOCATION => false,
    CURLOPT_CONNECTTIMEOUT => 10, CURLOPT_TIMEOUT => $path === '/v1/chat/completions' ? 0 : 45]);
// Forward chat deltas as they arrive. Other responses are small account JSON objects.
if ($path === '/v1/chat/completions') {
    header('X-Accel-Buffering: no');
    while (ob_get_level() > 0 && @ob_end_flush()) {}
    curl_setopt($curl, CURLOPT_WRITEFUNCTION, static function ($handle, $chunk) {
        if (connection_aborted()) return 0;
        if (!headers_sent()) {
            http_response_code(curl_getinfo($handle, CURLINFO_RESPONSE_CODE));
            $type = curl_getinfo($handle, CURLINFO_CONTENT_TYPE) ?: '';
            header('Content-Type: ' . (stripos($type, 'text/event-stream') === 0 ? 'text/event-stream' : 'application/json'));
        }
        echo $chunk;
        flush();
        return strlen($chunk);
    });
    if (!curl_exec($curl) && !headers_sent()) reject_request(502, 'The REACH service could not be reached.');
    exit;
}
curl_setopt($curl, CURLOPT_RETURNTRANSFER, true);
$reply = curl_exec($curl);
if ($reply === false) reject_request(502, 'The REACH service could not be reached. Please retry.');
$status = curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
http_response_code($status);
if ($exchange && $status >= 200 && $status < 300) {
    $session = json_decode($reply, true);
    if (!is_array($session)) reject_request(502, 'The sign-in service returned an invalid response.');
    if (isset($session['accessToken'])) {
        $token = $session['accessToken'];
        $until = strtotime($session['expiresAt'] ?? '');
        if (!is_string($token) || !preg_match('/^rch_session_[a-f0-9]{64}$/D', $token) || $until <= time())
            reject_request(502, 'The sign-in service returned an invalid session.');
        session_cookies($token, $until);
        // Only the non-secret account-switch marker goes back to JavaScript.
        echo json_encode(['browserSession' => device_id($token)]);
        exit;
    }
}
if ($path === '/v1/auth/logout' && ($status === 401 || ($status >= 200 && $status < 300))) session_cookies('', 1);
echo $reply;
