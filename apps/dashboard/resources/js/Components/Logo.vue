<script setup>
defineProps({ size: { type: Number, default: 30 }, word: { type: Boolean, default: true }, tone: { type: String, default: 'auto' } })
</script>
<template>
    <span class="logo" :class="`logo-${tone}`">
        <svg :width="size" :height="size" viewBox="0 0 64 64" aria-hidden="true" class="logo-mark">
            <defs><linearGradient id="nche-lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#34d399" /><stop offset="1" stop-color="#059669" /></linearGradient></defs>
            <rect width="64" height="64" rx="16" fill="#0b1220" />
            <path d="M22 29v-6a10 10 0 0 1 20 0v6" fill="none" stroke="url(#nche-lg)" stroke-width="5" stroke-linecap="round" />
            <rect x="15" y="28" width="34" height="24" rx="7" fill="url(#nche-lg)" />
            <circle cx="32" cy="38" r="3.6" fill="#0b1220" />
            <rect x="30.4" y="39" width="3.2" height="7" rx="1.6" fill="#0b1220" />
        </svg>
        <span v-if="word" class="logo-word">nche</span>
    </span>
</template>
