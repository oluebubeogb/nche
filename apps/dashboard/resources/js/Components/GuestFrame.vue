<script setup>
import { Link } from '@inertiajs/vue3'
import Icon from './Icon.vue'
import Logo from './Logo.vue'
defineProps({ kicker: String, title: String, lede: String })
</script>
<template>
    <div class="guest page">
        <section class="hero">
            <Link href="/" aria-label="Nche home"><Logo :size="30" tone="light" /></Link>
            <p class="kicker" style="color:#6ee7b7;margin-top:40px">{{ kicker }}</p>
            <h1 style="margin-top:6px">{{ title }}</h1>
            <p>{{ lede }}</p>
            <slot name="aside">
                <div class="chips">
                    <span class="chip"><Icon name="ShieldCheck" :size="14" /> White-label by default</span>
                    <span class="chip"><Icon name="Lock" :size="14" /> Multi-key lock</span>
                    <span class="chip"><Icon name="Zap" :size="14" /> Fails open, gates fail closed</span>
                </div>
            </slot>
        </section>
        <section class="panel">
            <slot />
        </section>
    </div>
</template>
