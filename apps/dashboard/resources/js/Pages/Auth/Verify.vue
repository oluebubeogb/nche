<script setup>
import { useForm } from '@inertiajs/vue3'
import GuestFrame from '../../Components/GuestFrame.vue'
import Icon from '../../Components/Icon.vue'
const form = useForm({})
</script>
<template>
    <GuestFrame kicker="Email" title="Check your inbox." lede="A site can be created after the address is confirmed.">
        <div class="card">
            <button class="btn" @click="form.post('/email/resend')"><Icon name="Mail" :size="16" /> Send it again</button>
        </div>
    </GuestFrame>
</template>
