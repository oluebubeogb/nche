<script setup>
import { nextTick, ref } from 'vue'
import { Link, useForm } from '@inertiajs/vue3'
import GuestFrame from '../../Components/GuestFrame.vue'
import Icon from '../../Components/Icon.vue'
import OtpInput from '../../Components/OtpInput.vue'

const form = useForm({ code: '' })
const recovery = ref(false)
const recoveryInput = ref(null)

function submit() {
    if (form.processing) return
    form.post('/two-factor', {
        preserveScroll: true,
        onError: () => { form.code = '' },
    })
}
function onComplete() {
    if (!recovery.value && form.code.length === 6) submit()
}
function toggle() {
    recovery.value = !recovery.value
    form.code = ''
    form.clearErrors()
    if (recovery.value) nextTick(() => recoveryInput.value?.focus())
}
</script>
<template>
    <GuestFrame kicker="Second factor" title="One more step to sign in." lede="Enter the code from your authenticator app to finish signing in.">
        <template #aside>
            <ul class="reassure">
                <li><Icon name="Smartphone" :size="16" /> Open your authenticator app to see the current code.</li>
                <li><Icon name="Clock" :size="16" /> Codes change every 30 seconds.</li>
                <li><Icon name="LifeBuoy" :size="16" /> Lost your phone? Use one of your recovery codes.</li>
            </ul>
        </template>

        <div class="card tfa-card">
            <div class="tfa-head">
                <span class="icon-badge"><Icon name="ShieldCheck" :size="20" /></span>
                <div>
                    <h2>{{ recovery ? 'Use a recovery code' : 'Enter your 6-digit code' }}</h2>
                    <p class="muted small">{{ recovery ? 'Each recovery code works once.' : 'From your authenticator app.' }}</p>
                </div>
            </div>

            <form @submit.prevent="submit">
                <template v-if="!recovery">
                    <OtpInput v-model="form.code" :invalid="!!form.errors.code" :disabled="form.processing" @complete="onComplete" />
                </template>
                <template v-else>
                    <label><span class="lab"><Icon name="LifeBuoy" :size="14" /> Recovery code</span>
                        <input ref="recoveryInput" v-model="form.code" class="recovery-input" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="40">
                    </label>
                </template>
                <p v-if="form.errors.code" class="error-box" role="alert"><Icon name="CircleAlert" :size="16" /> <span>{{ form.errors.code }}</span></p>
                <button class="btn wide" type="submit" :disabled="form.processing || !form.code">
                    <Icon name="LogIn" :size="16" /> {{ form.processing ? 'Checking…' : 'Continue' }}
                </button>
            </form>

            <div class="tfa-links">
                <button class="linklike" type="button" @click="toggle">
                    <Icon :name="recovery ? 'Smartphone' : 'LifeBuoy'" :size="15" />
                    {{ recovery ? 'Use my authenticator app instead' : 'Use a recovery code instead' }}
                </button>
                <Link href="/login" class="muted small">Back to sign in</Link>
            </div>
        </div>
    </GuestFrame>
</template>
