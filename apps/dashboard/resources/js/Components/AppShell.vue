<script setup>
import { Link, usePage } from '@inertiajs/vue3'
import { computed } from 'vue'
import Icon from './Icon.vue'
import Logo from './Logo.vue'
import ThemeToggle from './ThemeToggle.vue'

const page = usePage()
const links = [
    { href: '/app', label: 'Overview', icon: 'LayoutDashboard', exact: true },
    { href: '/app/sites', label: 'Sites', icon: 'Globe' },
    { href: '/app/logs', label: 'Live log', icon: 'Activity' },
    { href: '/app/audit', label: 'Audit log', icon: 'FileText' },
    { href: '/app/billing', label: 'Billing', icon: 'CreditCard' },
    { href: '/app/team', label: 'Team', icon: 'Users' },
    { href: '/app/security', label: 'Security', icon: 'ShieldCheck' },
    { href: '/docs/start', label: 'Docs', icon: 'BookOpen' },
]
const path = computed(() => (page.url || '').split('?')[0])
const active = (link) => (link.exact ? path.value === link.href : path.value.startsWith(link.href))
</script>
<template>
    <div class="shell page">
        <aside class="rail">
            <div class="brand-row">
                <Link href="/app" class="logo" aria-label="Nche dashboard"><Logo :size="28" /></Link>
                <ThemeToggle />
            </div>
            <nav aria-label="Main">
                <Link v-for="link in links" :key="link.href" :href="link.href" :class="{ active: active(link) }" :aria-current="active(link) ? 'page' : undefined">
                    <Icon :name="link.icon" :size="16" /> {{ link.label }}
                </Link>
            </nav>
            <div class="plan"><Icon name="ShieldCheck" :size="14" /> <span style="overflow:hidden;text-overflow:ellipsis">{{ page.props.auth.user?.email }}</span></div>
        </aside>
        <main class="main" id="main">
            <div v-if="page.props.flash.success" class="flash" role="status"><Icon name="Check" :size="16" /> {{ page.props.flash.success }}</div>
            <div v-if="page.props.flash.error" class="flash warn" role="alert">{{ page.props.flash.error }}</div>
            <slot />
        </main>
    </div>
</template>
