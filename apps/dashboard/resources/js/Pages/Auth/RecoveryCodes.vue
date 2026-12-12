<script setup>
import { ref } from 'vue'
import { useForm } from '@inertiajs/vue3'
import GuestFrame from '../../Components/GuestFrame.vue'
import Icon from '../../Components/Icon.vue'
import CopyButton from '../../Components/CopyButton.vue'

const props = defineProps({ codes: Array, reason: String, account: String })
const form = useForm({ saved: false })
const downloaded = ref(false)

function download() {
    const lines = [
        'Two-factor recovery codes',
        `Account: ${props.account}`,
        `Created: ${new Date().toISOString().slice(0, 10)}`,
        '',
        'Each code works once. Keep them somewhere safe and private.',
        '',
        ...props.codes,
        '',
    ]
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'recovery-codes.txt'
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    downloaded.value = true
}
</script>
<template>
    <GuestFrame kicker="Recovery codes" title="Save your way back in." lede="If you lose your phone, a recovery code lets you sign in.">
        <template #aside>
            <ul class="reassure">
                <li><Icon name="LifeBuoy" :size="16" /> Each code works once.</li>
                <li><Icon name="Lock" :size="16" /> Keep them somewhere safe, away from your phone.</li>
                <li><Icon name="RefreshCw" :size="16" /> You can make new codes later from Security.</li>
            </ul>
        </template>

        <div class="card tfa-card">
            <div class="tfa-head">
                <span class="icon-badge"><Icon name="LifeBuoy" :size="20" /></span>
                <div>
                    <h2>{{ reason === 'regenerated' ? 'Your new recovery codes' : 'Two-factor authentication is on' }}</h2>
                    <p class="muted small">These {{ codes.length }} codes are shown only once.</p>
                </div>
            </div>

            <p v-if="reason === 'regenerated'" class="note-box"><Icon name="ShieldAlert" :size="16" /> <span>Your old recovery codes no longer work.</span></p>

            <ul class="codes" aria-label="Recovery codes">
                <li v-for="(code, i) in codes" :key="code"><span class="code-no">{{ i + 1 }}</span><code>{{ code }}</code></li>
            </ul>

            <div class="code-actions">
                <CopyButton :text="codes.join('\n')" label="Copy all" />
                <button class="btn secondary sm" type="button" @click="download"><Icon name="Download" :size="15" /> {{ downloaded ? 'Downloaded' : 'Download .txt' }}</button>
            </div>

            <form @submit.prevent="form.post('/two-factor/recovery-codes')">
                <label class="confirm-saved">
                    <input v-model="form.saved" type="checkbox">
                    <span>I've saved these recovery codes somewhere safe.</span>
                </label>
                <p v-if="form.errors.saved" class="error-box" role="alert"><Icon name="CircleAlert" :size="16" /> <span>{{ form.errors.saved }}</span></p>
                <button class="btn wide" type="submit" :disabled="!form.saved || form.processing"><Icon name="ArrowRight" :size="16" /> Continue to dashboard</button>
            </form>
        </div>
    </GuestFrame>
</template>
