<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'

const props = defineProps({
    modelValue: { type: String, default: '' },
    length: { type: Number, default: 6 },
    invalid: { type: Boolean, default: false },
    disabled: { type: Boolean, default: false },
    autofocus: { type: Boolean, default: true },
    label: { type: String, default: '6-digit code' },
})
const emit = defineEmits(['update:modelValue', 'complete'])

const digits = ref(Array.from({ length: props.length }, (_, i) => props.modelValue[i] || ''))
const inputs = ref([])
const joined = computed(() => digits.value.join(''))

watch(() => props.modelValue, (value) => {
    const clean = String(value || '').replace(/\D/g, '').slice(0, props.length)
    if (clean !== joined.value) digits.value = Array.from({ length: props.length }, (_, i) => clean[i] || '')
})

function sync(focusNext = true) {
    emit('update:modelValue', joined.value)
    if (joined.value.length === props.length) emit('complete', joined.value)
    else if (focusNext) {
        const empty = digits.value.findIndex((d) => !d)
        if (empty >= 0) inputs.value[empty]?.focus()
    }
}

function onInput(index, event) {
    const raw = String(event.target.value || '').replace(/\D/g, '')
    if (raw.length > 1) {
        // Autofill or fast typing can drop several digits into one box.
        fill(raw, index)
        event.target.value = digits.value[index]
        return
    }
    digits.value[index] = raw
    event.target.value = raw
    if (raw && index < props.length - 1) inputs.value[index + 1]?.focus()
    emit('update:modelValue', joined.value)
    if (joined.value.length === props.length && digits.value.every(Boolean)) emit('complete', joined.value)
}

function fill(text, start = 0) {
    const chars = text.replace(/\D/g, '').split('')
    if (!chars.length) return
    // A full code always fills from the first box.
    const from = chars.length >= props.length ? 0 : start
    for (let i = from; i < props.length && chars.length; i++) digits.value[i] = chars.shift()
    const empty = digits.value.findIndex((d) => !d)
    inputs.value[empty >= 0 ? empty : props.length - 1]?.focus()
    sync(false)
}

function onPaste(index, event) {
    const text = event.clipboardData?.getData('text') || ''
    if (!text) return
    event.preventDefault()
    fill(text, index)
}

function onKeydown(index, event) {
    if (event.key === 'Backspace') {
        event.preventDefault()
        if (digits.value[index]) digits.value[index] = ''
        else if (index > 0) {
            digits.value[index - 1] = ''
            inputs.value[index - 1]?.focus()
        }
        emit('update:modelValue', joined.value)
    } else if (event.key === 'ArrowLeft' && index > 0) {
        event.preventDefault()
        inputs.value[index - 1]?.focus()
    } else if (event.key === 'ArrowRight' && index < props.length - 1) {
        event.preventDefault()
        inputs.value[index + 1]?.focus()
    }
}

function onFocus(event) {
    event.target.select?.()
}

onMounted(() => {
    if (props.autofocus) nextTick(() => inputs.value[0]?.focus())
})

defineExpose({ focus: () => inputs.value[0]?.focus() })
</script>
<template>
    <div class="otp" :class="{ invalid }" role="group" :aria-label="label">
        <input
            v-for="(_, i) in length"
            :key="i"
            :ref="(el) => (inputs[i] = el)"
            :id="i === 0 ? 'otp-0' : undefined"
            class="otp-box"
            :class="{ filled: !!digits[i] }"
            type="text"
            inputmode="numeric"
            pattern="[0-9]*"
            :autocomplete="i === 0 ? 'one-time-code' : 'off'"
            maxlength="6"
            :value="digits[i]"
            :disabled="disabled"
            :aria-label="`Digit ${i + 1} of ${length}`"
            :aria-invalid="invalid ? 'true' : undefined"
            @input="onInput(i, $event)"
            @keydown="onKeydown(i, $event)"
            @paste="onPaste(i, $event)"
            @focus="onFocus"
        >
    </div>
</template>
