<script setup>
import { useForm } from '@inertiajs/vue3'
import GuestFrame from '../../Components/GuestFrame.vue'
import Icon from '../../Components/Icon.vue'
defineProps({ secret: String, uri: String })
const form = useForm({ code: '' })
</script>
<template>
    <GuestFrame kicker="Second factor" title="Add this secret to an authenticator." lede="Shown once. Save the recovery codes that follow.">
        <form class="card" @submit.prevent="form.post('/two-factor/setup')">
            <p style="word-break: break-all"><strong>{{ secret }}</strong></p>
            <p class="muted">{{ uri }}</p>
            <label><span class="lab"><Icon name="KeyRound" :size="14" /> 6-digit code</span> <input v-model="form.code" inputmode="numeric" autocomplete="one-time-code"></label>
            <p v-if="form.errors.code" class="error">{{ form.errors.code }}</p>
            <button class="btn" type="submit">Confirm</button>
        </form>
    </GuestFrame>
</template>
