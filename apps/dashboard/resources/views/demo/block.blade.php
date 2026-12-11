<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>The evening edition — Iroko Review</title>
    <style>
        :root { color-scheme: light; }
        body { margin: 0; background: #f4efe6; color: #241c16; font-family: Palatino, "Iowan Old Style", Georgia, serif; }
        header { display: flex; justify-content: space-between; align-items: baseline; padding: 28px 8vw 18px; border-bottom: 1px solid #ddcfc0; }
        .mark { font-size: 28px; letter-spacing: -0.03em; }
        nav { display: flex; gap: 18px; font-family: "Avenir Next", "Segoe UI", sans-serif; font-size: 13px; letter-spacing: 0.08em; text-transform: uppercase; }
        main { max-width: 680px; margin: 0 auto; padding: 48px 24px 80px; }
        .kicker { font-family: "Avenir Next", "Segoe UI", sans-serif; letter-spacing: 0.14em; text-transform: uppercase; font-size: 12px; color: #8c3a2f; }
        h1 { font-weight: 500; font-size: 46px; line-height: 1.05; margin: 10px 0 18px; }
        p.lede { font-size: 20px; line-height: 1.5; }
        footer { padding: 24px 8vw 40px; color: #6d6258; font-family: "Avenir Next", "Segoe UI", sans-serif; font-size: 13px; }
    </style>
</head>
<body>
    <header>
        <div class="mark">Iroko Review</div>
        <nav><span>Essays</span><span>Fiction</span><span>Lagos</span></nav>
    </header>
    <main>
        <div class="kicker">Evening edition</div>
        <h1>The ferry was late, and so was the rain.</h1>
        <p class="lede">A dispatch from Apapa, set in the magazine’s own type. The notice below is only the words this site chose.</p>
        {!! $fragment !!}
    </main>
    <footer>Iroko Review · printed in Lagos</footer>
</body>
</html>
