<script setup>
import { Link } from '@inertiajs/vue3'
import { onMounted, ref } from 'vue'
import Icon from '../Components/Icon.vue'
import Logo from '../Components/Logo.vue'

defineProps({ plans: Array, tagline: String, loginUrl: String, registerUrl: String, features: Array, steps: Array, faqs: Array, snippets: Array })
const root = ref(null)
const tab = ref('node')
const naira = (kobo) => '₦' + Math.round((kobo || 0) / 100).toLocaleString()
const perks = {
    free: ['Bot blocking and rules', 'Invisible captcha', 'Honeypots'],
    starter: ['Everything in Free', 'Same-URL decoy', 'Time windows and one-time links', 'No badge'],
    pro: ['Everything in Starter', 'Multi-key lock and duress', 'Device binding', 'Proxy mode'],
    elite: ['Everything in Pro', 'Face gate (consent based)', '3-key lock minimum', 'Priority alerts'],
}

onMounted(() => {
    const nodes = root.value?.querySelectorAll('.reveal') || []
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) {
        nodes.forEach((node) => node.classList.add('in'))
        return
    }
    const watcher = new IntersectionObserver((entries) => entries.forEach((entry) => entry.isIntersecting && entry.target.classList.add('in')), { threshold: 0.12 })
    nodes.forEach((node) => watcher.observe(node))
})
</script>
<template>
    <div ref="root" class="market page">
        <header class="m-nav">
            <Link href="/" aria-label="Nche home"><Logo :size="30" tone="light" /></Link>
            <nav class="m-links" aria-label="Main">
                <a class="hide-sm" href="#features">Features</a>
                <a class="hide-sm" href="#pricing">Pricing</a>
                <a class="hide-sm" href="#faq">FAQ</a>
                <Link class="hide-xs" :href="loginUrl">Log in</Link>
                <Link class="btn primary sm" :href="registerUrl">Start free <Icon name="ArrowRight" :size="15" /></Link>
            </nav>
        </header>

        <section class="m-hero">
            <div>
                <span class="eyebrow"><Icon name="ShieldCheck" :size="14" /> {{ tagline }}</span>
                <h1 style="margin-top:18px">The quiet firewall that looks like your own site.</h1>
                <p>Block bots, slow the rushes, lock private pages behind keys only your people hold, and show everyone else a harmless decoy at the same URL. Visitors never see our name.</p>
                <div class="row" style="margin-top:26px">
                    <Link class="btn primary" :href="registerUrl">Protect a site free <Icon name="ArrowRight" :size="16" /></Link>
                    <Link class="btn ghost" :href="loginUrl"><Icon name="LogIn" :size="16" /> Log in</Link>
                </div>
                <div class="chips">
                    <span class="chip"><Icon name="Globe" :size="13" /> Laravel · Express · Next.js · Proxy</span>
                    <span class="chip"><Icon name="CreditCard" :size="13" /> Paystack or Monnify</span>
                </div>
            </div>
            <div class="lockviz" aria-hidden="true">
                <span class="ring"></span><span class="ring"></span><span class="ring"></span>
                <img class="core" :src="'/brand/logo-mark.svg'" alt="">
            </div>
        </section>

        <section id="features" class="section">
            <p class="kicker reveal">What it watches</p>
            <h2 class="reveal">Protection that stays out of sight.</h2>
            <p class="muted reveal" style="max-width:40rem">Each challenge renders inside your own layout, on your own domain, with your fonts and colours.</p>
            <div class="feat">
                <article v-for="feature in features" :key="feature.title" class="card reveal">
                    <span class="icon-badge"><Icon :name="feature.icon || 'Shield'" :size="19" /></span>
                    <h3 style="margin:14px 0 6px">{{ feature.title }}</h3>
                    <p class="muted" style="margin:0">{{ feature.body }}</p>
                </article>
            </div>
        </section>

        <section class="section" style="padding-top:0">
            <p class="kicker reveal">How it works</p>
            <h2 class="reveal">Three steps, then it keeps watch.</h2>
            <div class="steps">
                <article v-for="(step, index) in steps" :key="step.title" class="card reveal">
                    <div class="step-no">0{{ index + 1 }}</div>
                    <h3 style="margin:8px 0 6px">{{ step.title }}</h3>
                    <p class="muted" style="margin:0">{{ step.body }}</p>
                </article>
            </div>
        </section>

        <section class="section" style="padding-top:0">
            <p class="kicker reveal">Install</p>
            <h2 class="reveal">A few lines, then the rules are yours.</h2>
            <div class="tabs" role="tablist">
                <button v-for="snippet in snippets" :key="snippet.id" class="tab" :class="{ on: tab === snippet.id }" type="button" role="tab" :aria-selected="tab === snippet.id" @click="tab = snippet.id">{{ snippet.label }}</button>
            </div>
            <pre v-for="snippet in snippets" v-show="tab === snippet.id" :key="snippet.id">{{ snippet.code }}</pre>
        </section>

        <section id="pricing" class="section" style="padding-top:0">
            <p class="kicker reveal">Pricing in naira</p>
            <h2 class="reveal">Pay ahead. Stay protected.</h2>
            <p class="muted reveal">Twelve months cost the same as ten. Protection keeps running past your allowance.</p>
            <div class="prices" style="margin-top:22px">
                <article v-for="plan in plans" :key="plan.code" class="card reveal" :class="{ featured: plan.code === 'pro' }">
                    <div class="row between"><p class="kicker" style="margin:0">{{ plan.name }}</p><span v-if="plan.code === 'pro'" class="pill ok">Popular</span></div>
                    <div class="stat" style="margin-top:8px">{{ naira(plan.price_kobo_monthly) }}<span class="muted" style="font-size:14px;font-weight:500"> / mo</span></div>
                    <p class="muted small">{{ Number(plan.limits.decisions).toLocaleString() }} decisions · {{ plan.limits.sites }} {{ plan.limits.sites === 1 ? 'site' : 'sites' }}</p>
                    <ul style="list-style:none;padding:0;margin:12px 0 0;display:grid;gap:6px;font-size:14px">
                        <li v-for="perk in perks[plan.code] || []" :key="perk" class="row" style="gap:8px;flex-wrap:nowrap"><Icon name="Check" :size="15" style="color:var(--accent)" /> {{ perk }}</li>
                    </ul>
                </article>
            </div>
        </section>

        <section id="faq" class="section faq" style="padding-top:0">
            <p class="kicker reveal">FAQ</p>
            <h2 class="reveal">A few honest answers.</h2>
            <details v-for="item in faqs" :key="item.q" class="reveal">
                <summary>{{ item.q }}</summary>
                <p class="muted">{{ item.a }}</p>
            </details>
        </section>

        <footer class="m-foot">
            <Logo :size="24" />
            <div>
                <Link :href="loginUrl">Log in</Link>
                <Link :href="registerUrl">Sign up</Link>
                <Link href="/docs/start">Docs</Link>
                <Link href="/legal/terms">Terms</Link>
                <Link href="/legal/privacy">Privacy</Link>
                <Link href="/legal/aup">Acceptable use</Link>
            </div>
        </footer>
    </div>
</template>
