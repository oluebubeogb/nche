<script setup>
import { ref } from 'vue'
import Icon from './Icon.vue'
const dark = ref(document.documentElement.classList.contains('dark'))
function flip() {
    dark.value = !dark.value
    document.documentElement.classList.toggle('dark', dark.value)
    localStorage.setItem('theme', dark.value ? 'dark' : 'light')
}
</script>
<template>
    <button class="theme-toggle" type="button" :aria-label="dark ? 'Use light theme' : 'Use dark theme'" @click="flip">
        <Icon :name="dark ? 'Sun' : 'Moon'" :size="16" />
    </button>
</template>
