<script setup>
import { Link } from '@inertiajs/vue3'
import AppShell from '../../Components/AppShell.vue'
defineProps({ title: String, body: String })
</script>
<template>
    <AppShell>
        <p class="kicker">Docs</p>
        <h1>{{ title }}</h1>
        <p>{{ body }}</p>
        <p class="row">
            <Link href="/docs/start">Start</Link>
            <Link href="/docs/express">Express</Link>
            <Link href="/docs/laravel">Laravel</Link>
            <Link href="/docs/next">Next.js</Link>
            <Link href="/docs/snippet">Snippet</Link>
            <Link href="/docs/trouble">Trouble</Link>
        </p>
    </AppShell>
</template>
