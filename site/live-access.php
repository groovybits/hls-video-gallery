<?php
declare(strict_types=1);

/*
 * Authenticated, same-origin playback discovery for the current live session.
 *
 * The worker's status file may contain operational fields needed on the server.
 * Never return that object directly: every response field below is deliberately
 * allowlisted and reconstructed from validated scalar values.
 */

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: private, no-store, max-age=0, must-revalidate');
header('Pragma: no-cache');
header('Expires: 0');
header('X-Content-Type-Options: nosniff');

const LIVE_STATUS_SCHEMA_VERSION = 1;
const LIVE_DEFAULT_HEARTBEAT_TIMEOUT = 15;
const LIVE_MIN_HEARTBEAT_TIMEOUT = 5;
const LIVE_MAX_HEARTBEAT_TIMEOUT = 300;

function live_json_response(int $status, array $body): void
{
    http_response_code($status);
    echo json_encode($body, JSON_UNESCAPED_SLASHES);
    exit;
}

function live_error(int $status, string $message): void
{
    live_json_response($status, [
        'schema_version' => LIVE_STATUS_SCHEMA_VERSION,
        'enabled' => false,
        'online' => false,
        'state' => 'unavailable',
        'error' => $message,
    ]);
}

function live_load_status(string $path): ?array
{
    $raw = @file_get_contents($path);
    if ($raw === false || strlen($raw) > 262144) {
        return null;
    }
    $value = json_decode($raw, true);
    return is_array($value) ? $value : null;
}

function live_epoch($value): ?int
{
    if (is_int($value)) {
        return $value > 0 ? $value : null;
    }
    if (is_float($value) && is_finite($value) && floor($value) === $value) {
        $integer = (int)$value;
        return $integer > 0 ? $integer : null;
    }
    if (!is_string($value)) {
        return null;
    }
    $text = trim($value);
    if (preg_match('/^[1-9][0-9]{8,10}$/', $text)) {
        return (int)$text;
    }
    if (!preg_match('/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?(?:Z|[+-][0-9]{2}:[0-9]{2})$/', $text)) {
        return null;
    }
    try {
        $date = new DateTimeImmutable($text);
    } catch (Throwable $error) {
        return null;
    }
    $epoch = $date->getTimestamp();
    return $epoch > 0 ? $epoch : null;
}

function live_iso8601(?int $epoch): ?string
{
    return $epoch === null ? null : gmdate('Y-m-d\TH:i:s\Z', $epoch);
}

function live_session_id($value): ?string
{
    if (!is_string($value)) {
        return null;
    }
    $session = trim($value);
    return preg_match('/^[A-Za-z0-9][A-Za-z0-9_-]{23,63}$/', $session) ? $session : null;
}

function live_safe_title($value): ?string
{
    if (
        !is_string($value)
        || preg_match('//u', $value) !== 1
        || preg_match('/[\x00-\x1f\x7f]/', $value)
    ) {
        return null;
    }
    $title = trim((string)preg_replace('/\s+/u', ' ', $value));
    if (
        strpos($title, '://') !== false
        || strpos($title, '../') !== false
        || strpos($title, '..\\') !== false
        || preg_match('/^(?:[\/\\\\]|[A-Za-z]:[\/\\\\])/', $title)
    ) {
        return null;
    }
    return $title !== '' && strlen($title) <= 160 ? $title : null;
}

function live_state($value): string
{
    $state = is_string($value) ? strtolower(trim($value)) : 'offline';
    $aliases = [
        'disabled' => 'offline',
        'idle' => 'offline',
        'stopped' => 'offline',
        'connecting' => 'starting',
        'preparing' => 'starting',
        'publishing' => 'live',
        'online' => 'live',
        'stopping' => 'ending',
        'finalizing' => 'ending',
        'archiving' => 'archive',
        'processing' => 'archive',
        'failed' => 'error',
    ];
    if (isset($aliases[$state])) {
        $state = $aliases[$state];
    }
    return in_array($state, ['offline', 'starting', 'live', 'ending', 'error', 'archive'], true)
        ? $state
        : 'error';
}

function live_safe_archive($value): ?array
{
    if (!is_array($value)) {
        return null;
    }
    if (($value['enabled'] ?? false) !== true) {
        return [
            'enabled' => false,
            'state' => 'idle',
        ];
    }
    $state = is_string($value['state'] ?? null)
        ? strtolower(trim((string)$value['state']))
        : 'idle';
    $aliases = [
        'complete' => 'ready',
        'completed' => 'ready',
        'failed' => 'error',
        'archiving' => 'saving',
        'processing' => 'saving',
        'copying' => 'saving',
    ];
    if (isset($aliases[$state])) {
        $state = $aliases[$state];
    }
    if (!in_array($state, [
        'disabled', 'idle', 'recording', 'saving', 'finalizing',
        'queued', 'ready', 'error',
    ], true)) {
        $state = 'error';
    }
    $result = [
        'enabled' => true,
        'state' => $state,
    ];
    $videoId = $value['video_id'] ?? null;
    if ($state === 'ready' && is_string($videoId) && preg_match('/^[0-9a-f]{18}$/', $videoId)) {
        $result['video_id'] = $videoId;
    }
    if ($state === 'error' && !empty($value['error'])) {
        $result['error'] = 'The replay could not be saved.';
    }
    return $result;
}

function live_hls_cookie_path(): string
{
    $script = $_SERVER['SCRIPT_NAME'] ?? '';
    if (
        !is_string($script)
        || preg_match('#^/[A-Za-z0-9._~%/-]{1,512}$#D', $script) !== 1
    ) {
        return '/live/';
    }
    $slash = strrpos($script, '/');
    $base = $slash === false ? '' : substr($script, 0, $slash);
    return ($base === '' ? '' : $base) . '/live/';
}

function live_issue_hls_cookie(): void
{
    header(
        'Set-Cookie: cookieCheck=1; Path=' . live_hls_cookie_path()
        . '; Secure; HttpOnly; SameSite=Strict',
        false
    );
}

function live_status_response(
    bool $enabled,
    string $state,
    ?string $session,
    ?string $hlsUrl,
    ?int $started,
    ?int $updated,
    ?array $archive,
    ?string $title
): array {
    $response = [
        'schema_version' => LIVE_STATUS_SCHEMA_VERSION,
        'enabled' => $enabled,
        'online' => $state === 'live' && $session !== null && $hlsUrl !== null,
        'state' => $state,
        'session_id' => $session,
        'hls_url' => $hlsUrl,
        'started_at' => live_iso8601($started),
        'updated_at' => live_iso8601($updated),
    ];
    if ($archive !== null) {
        $response['archive'] = $archive;
    }
    if ($title !== null) {
        $response['title'] = $title;
    }
    return $response;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    header('Allow: GET');
    live_error(405, 'GET required');
}

$status = live_load_status(__DIR__ . '/data/live-status.json');
if ($status === null || ($status['schema_version'] ?? null) !== LIVE_STATUS_SCHEMA_VERSION) {
    live_error(503, 'Live status is unavailable');
}

$enabled = ($status['enabled'] ?? false) === true;
$state = $enabled ? live_state($status['state'] ?? null) : 'offline';
$archive = live_safe_archive($status['archive'] ?? null);
if ($state === 'archive' && ($archive === null || $archive['enabled'] !== true)) {
    $state = 'offline';
}
$updated = live_epoch($status['updated_at'] ?? ($status['heartbeat_at'] ?? null));
$timeoutValue = $status['heartbeat_timeout_seconds'] ?? LIVE_DEFAULT_HEARTBEAT_TIMEOUT;
$timeout = is_int($timeoutValue) ? $timeoutValue : LIVE_DEFAULT_HEARTBEAT_TIMEOUT;
$timeout = max(LIVE_MIN_HEARTBEAT_TIMEOUT, min(LIVE_MAX_HEARTBEAT_TIMEOUT, $timeout));
$now = time();
$activeState = in_array($state, ['starting', 'live', 'ending', 'archive'], true);
if ($enabled && $activeState && ($updated === null || $updated > $now + 30 || $now - $updated > $timeout)) {
    $state = 'error';
}

$currentSession = live_session_id($status['session_id'] ?? null);
if ($state === 'live' && $currentSession === null) {
    $state = 'error';
}
$requestedSession = null;
if (array_key_exists('session', $_GET)) {
    $requestedSession = live_session_id($_GET['session']);
    if ($requestedSession === null) {
        live_error(400, 'Invalid live session');
    }
    if ($currentSession === null || !hash_equals($currentSession, $requestedSession)) {
        live_error(409, 'The live session changed');
    }
}

$started = live_epoch($status['started_at'] ?? null);
if ($started !== null && ($started > $now + 30 || ($updated !== null && $started > $updated))) {
    $started = null;
}

$session = null;
$hlsUrl = null;
if ($state === 'live' && $currentSession !== null) {
    $session = $currentSession;
    $hlsUrl = 'live/' . rawurlencode($currentSession) . '/index.m3u8';
    live_issue_hls_cookie();
} elseif ($requestedSession !== null) {
    live_error(409, 'The live session is not playable');
}

live_json_response(200, live_status_response(
    $enabled,
    $state,
    $session,
    $hlsUrl,
    $started,
    $updated,
    $archive,
    live_safe_title($status['title'] ?? null)
));
