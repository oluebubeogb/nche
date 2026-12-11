import { createApp, h } from 'vue'
import { createInertiaApp, router } from '@inertiajs/vue3'
import '@fontsource-variable/inter'

const stored = localStorage.getItem('theme')
if (stored === 'dark' || (!stored && window.matchMedia('(prefers-color-scheme: dark)').matches)) document.documentElement.classList.add('dark')

router.on('start', () => document.documentElement.classList.add('is-nav'))
router.on('finish', () => document.documentElement.classList.remove('is-nav'))

createInertiaApp({
    resolve: (name) => {
        const pages = import.meta.glob('./Pages/**/*.vue')
        const page = pages[`./Pages/${name}.vue`]
        if (!page) {
            throw new Error(`Missing page ${name}`)
        }
        return page()
    },
    setup({ el, App, props, plugin }) {
        createApp({ render: () => h(App, props) }).use(plugin).mount(el)
    },
    title: (title) => (title ? `${title} · Nche` : 'Nche'),
    progress: { color: '#10b981' },
})
