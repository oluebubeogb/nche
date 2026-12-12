<script setup>
import { computed } from 'vue'
import {
    Activity, AlertTriangle, ChevronDown, CircleAlert, ClipboardCheck, Keyboard, LifeBuoy, RefreshCw, ShieldAlert, ArrowRight, Bell, BookOpen, Bot, Check, Clock, Copy, CreditCard, Download, Eye, EyeOff, FileText, Fingerprint, Gauge, Globe, HelpCircle, Inbox, KeyRound, LayoutDashboard, Link2, Lock, LogIn, LogOut, Mail, Moon, Palette, Plus, Puzzle, QrCode, Radar, ScanFace, Server, Shield, ShieldCheck, Siren, Smartphone, Sparkles, Sun, Trash2, UserPlus, Users, Zap,
} from '@lucide/vue'

const icons = {
    Activity, AlertTriangle, ChevronDown, CircleAlert, ClipboardCheck, Keyboard, LifeBuoy, RefreshCw, ShieldAlert, ArrowRight, Bell, BookOpen, Bot, Check, Clock, Copy, CreditCard, Download, Eye, EyeOff, FileText, Fingerprint, Gauge, Globe, HelpCircle, Inbox, KeyRound, LayoutDashboard, Link2, Lock, LogIn, LogOut, Mail, Moon, Palette, Plus, Puzzle, QrCode, Radar, ScanFace, Server, Shield, ShieldCheck, Siren, Smartphone, Sparkles, Sun, Trash2, UserPlus, Users, Zap,
}
const props = defineProps({ name: { type: String, required: true }, size: { type: [Number, String], default: 18 } })
const cmp = computed(() => icons[props.name] || Shield)
</script>
<template>
    <component :is="cmp" class="icon" :size="size" :stroke-width="1.75" aria-hidden="true" />
</template>
