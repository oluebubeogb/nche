<script setup>
import { ref } from 'vue'
import { useForm } from '@inertiajs/vue3'
import GuestFrame from '../../Components/GuestFrame.vue'
import Icon from '../../Components/Icon.vue'
import OtpInput from '../../Components/OtpInput.vue'
import CopyButton from '../../Components/CopyButton.vue'

defineProps({ qr: String, secret: String, secretGrouped: String, account: String, issuer: String })
const form = useForm({ code: '' })
const showManual = ref(false)

function submit() {
    if (form.processing) return
    form.post('/two-factor/setup', {
        preserveScroll: true,
        onError: () => { form.code = '' },
    })
}
function onComplete() {
    if (form.code.length === 6) submit()
}
</script>
<template>
    <GuestFrame kicker="Second factor" title="Secure your account in three steps." lede="Two-factor authentication asks for a code from your phone as well as your password.">
        <template #aside>
            <ul class="reassure">
                <li><Icon name="Smartphone" :size="16" /> Codes are made on your phone and work offline.</li>
                <li><Icon name="LifeBuoy" :size="16" /> Recovery codes come next, in case you lose your phone.</li>
                <li><Icon name="Lock" :size="16" /> Your setup key is created on this server and never sent to another service.</li>
            </ul>
        </template>

        <div class="card tfa-card">
            <div class="tfa-head">
                <span class="icon-badge"><Icon name="ShieldCheck" :size="20" /></span>
                <div>
                    <h2>Set up two-factor authentication</h2>
                    <p class="muted small">Takes about a minute.</p>
                </div>
            </div>

            <ol class="tfa-steps">
                <li class="tfa-step">
                    <span class="tfa-no">1</span>
                    <div class="tfa-body">
                        <h3>Install an authenticator app</h3>
                        <p class="muted small">Google Authenticator, Microsoft Authenticator, Authy or 1Password all work.</p>
                    </div>
                </li>
                <li class="tfa-step">
                    <span class="tfa-no">2</span>
                    <div class="tfa-body">
                        <h3>Scan this QR code</h3>
                        <p class="muted small">In the app, choose to add an account, then scan.</p>
                        <div class="qr-frame">
                            <div class="qr qr-lg" role="img" aria-label="QR code for your authenticator app" v-html="qr"></div>
                        </div>
                        <button class="disclosure" type="button" :aria-expanded="showManual ? 'true' : 'false'" aria-controls="manual-key" @click="showManual = !showManual">
                            <Icon name="Keyboard" :size="15" />
                            <span>Can't scan? Enter this key manually</span>
                            <Icon name="ChevronDown" :size="15" class="chev" :class="{ open: showManual }" />
                        </button>
                        <div v-if="showManual" id="manual-key" class="manual">
                            <code class="manual-key"><span v-for="group in secretGrouped.split(' ')" :key="group">{{ group }}</span></code>
                            <CopyButton :text="secret" label="Copy key" />
                            <p class="muted small manual-hint">
                                Account: <strong>{{ issuer }}</strong> <span class="nowrap-safe">({{ account }})</span><br>
                                Type: time-based. Spaces don't matter.
                            </p>
                        </div>
                    </div>
                </li>
                <li class="tfa-step">
                    <span class="tfa-no">3</span>
                    <div class="tfa-body">
                        <form @submit.prevent="submit">
                            <h3><label for="otp-0" class="plain-label">Enter the 6-digit code</label></h3>
                            <p class="muted small">Type the code the app shows now. It confirms itself when all 6 digits are in.</p>
                            <OtpInput v-model="form.code" :invalid="!!form.errors.code" :disabled="form.processing" :autofocus="false" @complete="onComplete" />
                            <p v-if="form.errors.code" class="error-box" role="alert"><Icon name="CircleAlert" :size="16" /> <span>{{ form.errors.code }}</span></p>
                            <button class="btn wide" type="submit" :disabled="form.processing || form.code.length !== 6">
                                <Icon name="Check" :size="16" /> {{ form.processing ? 'Checking…' : 'Confirm and continue' }}
                            </button>
                        </form>
                    </div>
                </li>
            </ol>
        </div>
    </GuestFrame>
</template>
