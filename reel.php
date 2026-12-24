<?php
/**
 * Vista previa (OpenGraph) de un reel compartido: /reel/TOKEN.
 *
 * Igual que ficha.php: WhatsApp no ejecuta JavaScript, así que aquí se
 * inyectan las etiquetas og: (título y portada del reel) en el index.html de
 * la app. El humano ve la app normal; el robot de WhatsApp ve la portada.
 */

$token = isset($_GET['token']) ? preg_replace('/[^A-Za-z0-9]/', '', $_GET['token']) : '';

// Los sustituye el workflow de deploy desde los secrets.
$SUPABASE = 'https://ystxicgrryyzhrxinsbq.supabase.co';
$ANON     = 'sb_publishable_vWpgej-J549DakTpiXRZYA_ceu_y9rl';
$BASE     = 'https://valeraapp.valerarealestate.com';

$ogTitle = 'Valera Real Estate';
$ogDesc  = 'Mira este video';
$ogImage = '';

if ($token !== '') {
    $url = $SUPABASE . '/rest/v1/rpc/reel_vista_previa';
    $body = json_encode(['p_token' => $token]);
    $headers = ["apikey: $ANON", "Authorization: Bearer $ANON", 'Content-Type: application/json', 'Accept: application/json'];
    $raw = false;
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_POST           => true,
            CURLOPT_POSTFIELDS     => $body,
            CURLOPT_HTTPHEADER     => $headers,
            CURLOPT_TIMEOUT        => 6,
            CURLOPT_CONNECTTIMEOUT => 4,
        ]);
        $res = curl_exec($ch);
        if ($res !== false && curl_getinfo($ch, CURLINFO_HTTP_CODE) === 200) $raw = $res;
        curl_close($ch);
    }
    if ($raw === false) {
        $ctx = stream_context_create(['http' => [
            'method' => 'POST', 'header' => implode("\r\n", $headers) . "\r\n", 'content' => $body, 'timeout' => 6,
        ]]);
        $raw = @file_get_contents($url, false, $ctx);
    }
    $r = $raw ? json_decode($raw, true) : null;
    if (is_array($r)) {
        if (!empty($r['titulo'])) $ogTitle = $r['titulo'];
        if (!empty($r['descripcion'])) $ogDesc = mb_substr($r['descripcion'], 0, 180);
        if (!empty($r['portada'])) {
            $pub = $SUPABASE . '/storage/v1/object/public/vu-reels-portadas/' . $r['portada'];
            $ogImage = 'https://wsrv.nl/?url=' . rawurlencode($pub) . '&w=1200&h=630&fit=cover&output=jpg';
        }
    }
}

$ogUrl = $BASE . '/reel/' . $token;
$meta  = '<meta property="og:type" content="video.other">' . "\n";
$meta .= '<meta property="og:site_name" content="Valera Real Estate">' . "\n";
$meta .= '<meta property="og:locale" content="es_MX">' . "\n";
$meta .= '<meta property="og:title" content="' . htmlspecialchars($ogTitle, ENT_QUOTES) . '">' . "\n";
$meta .= '<meta property="og:description" content="' . htmlspecialchars($ogDesc, ENT_QUOTES) . '">' . "\n";
$meta .= '<meta property="og:url" content="' . htmlspecialchars($ogUrl, ENT_QUOTES) . '">' . "\n";
if ($ogImage !== '') {
    $meta .= '<meta property="og:image" content="' . htmlspecialchars($ogImage, ENT_QUOTES) . '">' . "\n";
    $meta .= '<meta property="og:image:width" content="1200">' . "\n";
    $meta .= '<meta property="og:image:height" content="630">' . "\n";
    $meta .= '<meta name="twitter:card" content="summary_large_image">' . "\n";
}
$meta .= '<meta name="description" content="' . htmlspecialchars($ogDesc, ENT_QUOTES) . '">' . "\n";

$html = @file_get_contents(__DIR__ . '/index.html');
if ($html === false) { header('Location: ' . $BASE . '/'); exit; }
// substr_replace y no preg_replace: el texto puede traer "$" (ver ficha.php).
$pos = stripos($html, '</head>');
$out = $pos !== false ? substr_replace($html, $meta, $pos, 0) : $html;

header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: public, max-age=300');
echo $out;
