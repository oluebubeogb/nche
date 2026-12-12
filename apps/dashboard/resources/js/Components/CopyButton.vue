<script setup>
import { ref } from 'vue'
import Icon from './Icon.vue'

const props = defineProps({ text: { type: String, required: true }, label: { type: String, default: 'Copy' } })
const copied = ref(false)
const failed = ref(false)

async function copy() {
    failed.value = false
    try {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(props.text)
        } else {
            const area = document.createElement('textarea')
            area.value = props.text
            area.setAttribute('readonly', '')
            area.style.position = 'fixed'
            area.style.opacity = '0'
            document.body.appendChild(area)
            area.select()
            const ok = document.execCommand('copy')
            document.body.removeChild(area)
            if (!ok) throw new Error('copy failed')
        }
        copied.value = true
        setTimeout(() => (copied.value = false), 1800)
    } catch {
        failed.value = true
    }
}
</script>
<template>
    <button class="btn secondary sm" type="button" @click="copy">
        <Icon :name="copied ? 'Check' : 'Copy'" :size="15" />
        <span>{{ copied ? 'Copied' : failed ? 'Select and copy' : label }}</span>
    </button>
</template>
