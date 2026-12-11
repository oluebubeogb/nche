<script setup>
import { onMounted, ref } from 'vue'

const props = defineProps({
    value: { type: Number, default: 0 },
    text: { type: String, default: '' },
})
const shown = ref(props.text || '0')

onMounted(() => {
    if (props.text) {
        shown.value = props.text
        return
    }
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const target = Number(props.value) || 0
    if (reduce) {
        shown.value = target.toLocaleString()
        return
    }
    const start = performance.now()
    const step = (now) => {
        const t = Math.min(1, (now - start) / 800)
        const eased = 1 - (1 - t) ** 3
        shown.value = Math.round(target * eased).toLocaleString()
        if (t < 1) requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
})
</script>
<template>
    <span>{{ shown }}</span>
</template>
