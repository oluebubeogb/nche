<script setup>
import Icon from './Icon.vue'
defineProps({ title: String, body: String, icon: { type: String, default: 'Sparkles' } })
</script>
<template>
    <div class="empty">
        <Icon :name="icon" :size="28" />
        <strong>{{ title }}</strong>
        <span>{{ body }}</span>
    </div>
</template>
