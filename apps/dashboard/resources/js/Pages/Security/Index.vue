<script setup>
import { useForm } from '@inertiajs/vue3'
import AppShell from '../../Components/AppShell.vue'
import Icon from '../../Components/Icon.vue'

defineProps({ twoFactorOn: Boolean, recoveryLeft: Number, recoveryTotal: Number })
const form = useForm({ code: '' })
function submit() {
    form.post('/app/security/recovery-codes', { preserveScroll: true, onFinish: () => form.reset('code') })
}
</script>
<template>
    <AppShell>
        <p class="kicker" style="display:flex;align-items:center;gap:8px"><Icon name="ShieldCheck" :size="14" /> Security</p>
        <h1>Your sign-in security</h1>
        <p class="lede">Two-factor authentication and recovery codes for your own login.</p>

        <section class="card" style="margin-top:18px">
            <div class="between">
                <h2 class="row"><Icon name="Smartphone" :size="18" /> Two-factor authentication</h2>
                <span class="pill" :class="twoFactorOn ? 'ok' : 'warn'">{{ twoFactorOn ? 'On' : 'Not set up' }}</span>
            </div>
            <p class="muted small" v-if="twoFactorOn">Signing in asks for a code from your authenticator app.</p>
            <p class="muted small" v-else>Set it up to protect your account.</p>
        </section>

        <section class="card tint-gold" style="margin-top:18px">
            <div class="between">
                <h2 class="row"><Icon name="LifeBuoy" :size="18" /> Recovery codes</h2>
                <span class="pill" :class="recoveryLeft <= 2 ? 'warn' : ''">{{ recoveryLeft }} of {{ recoveryTotal }} left</span>
            </div>
            <p class="muted small">Recovery codes let you sign in if you lose your phone. Making new codes turns off all the old ones.</p>
            <form v-if="twoFactorOn" @submit.prevent="submit" style="margin-top:12px;max-width:360px">
                <label><span class="lab"><Icon name="KeyRound" :size="14" /> Current 6-digit code</span>
                    <input v-model="form.code" inputmode="numeric" autocomplete="one-time-code" maxlength="10">
                </label>
                <p v-if="form.errors.code" class="error-box" role="alert"><Icon name="CircleAlert" :size="16" /> <span>{{ form.errors.code }}</span></p>
                <button class="btn" type="submit" :disabled="form.processing || !form.code"><Icon name="RefreshCw" :size="16" /> Regenerate recovery codes</button>
            </form>
        </section>
    </AppShell>
</template>
