<script setup>
import { useForm } from '@inertiajs/vue3'
import GuestFrame from '../../Components/GuestFrame.vue'
import Icon from '../../Components/Icon.vue'
const form = useForm({ code: '' })
</script>
<template>
    <GuestFrame kicker="Second factor" title="Enter the current code." lede="Six digits from your authenticator, or a recovery code.">
        <form class="card" @submit.prevent="form.post('/two-factor')">
            <label><span class="lab"><Icon name="KeyRound" :size="14" /> Code</span> <input v-model="form.code" autocomplete="one-time-code"></label>
            <p v-if="form.errors.code" class="error">{{ form.errors.code }}</p>
            <button class="btn" type="submit">Enter</button>
        </form>
    </GuestFrame>
</template>
