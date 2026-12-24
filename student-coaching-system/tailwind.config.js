/**
 * Bu dört renk index.css içindeki değişkenlerden gelir: genel sayfalarda Tailwind'in
 * kendi değerleri, panel içinde (html.app-shell / html.mobile-app-viewport) logo renkleri.
 */
const panelRamp = (name) =>
	Object.fromEntries(
		[50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((k) => [k, `rgb(var(--c-${name}-${k}) / <alpha-value>)`])
	);

/** @type {import('tailwindcss').Config} */
module.exports = {
	darkMode: ['class'],
	content: [
		'./pages/**/*.{ts,tsx}',
		'./components/**/*.{ts,tsx}',
		'./app/**/*.{ts,tsx}',
		'./src/**/*.{ts,tsx}',
	],
	theme: {
		container: {
			center: true,
			padding: '2rem',
			screens: {
				'2xl': '1400px',
			},
		},
		extend: {
			colors: {
				blue: panelRamp('blue'),
				indigo: panelRamp('indigo'),
				violet: panelRamp('violet'),
				purple: panelRamp('purple'),
				/** Logo laciverti ve kırmızısı */
				brand: { 50: '#eef3fc', 100: '#dae4f8', 200: '#b7caf1', 300: '#86a4e5', 400: '#4f78d3', 500: '#1f52bc', 600: '#003399', 700: '#002b80', 800: '#022368', 900: '#061d52', 950: '#031236' },
				vipred: { 50: '#fef1f1', 100: '#fde0e1', 500: '#ef2f36', 600: '#e2121a', 700: '#bc0d14' },
				border: 'hsl(var(--border))',
				input: 'hsl(var(--input))',
				ring: 'hsl(var(--ring))',
				background: 'hsl(var(--background))',
				foreground: 'hsl(var(--foreground))',
				primary: {
					DEFAULT: '#2B5D3A',
					foreground: 'hsl(var(--primary-foreground))',
				},
				secondary: {
					DEFAULT: '#4A90E2',
					foreground: 'hsl(var(--secondary-foreground))',
				},
				accent: {
					DEFAULT: '#F5A623',
					foreground: 'hsl(var(--accent-foreground))',
				},
				destructive: {
					DEFAULT: 'hsl(var(--destructive))',
					foreground: 'hsl(var(--destructive-foreground))',
				},
				muted: {
					DEFAULT: 'hsl(var(--muted))',
					foreground: 'hsl(var(--muted-foreground))',
				},
				popover: {
					DEFAULT: 'hsl(var(--popover))',
					foreground: 'hsl(var(--popover-foreground))',
				},
				card: {
					DEFAULT: 'hsl(var(--card))',
					foreground: 'hsl(var(--card-foreground))',
				},
			},
			boxShadow: {
				panel: '0 1px 2px rgb(6 29 82 / 0.05), 0 10px 24px -18px rgb(6 29 82 / 0.25)',
			},
			opacity: { 12: '0.12' },
			borderRadius: {
				lg: 'var(--radius)',
				md: 'calc(var(--radius) - 2px)',
				sm: 'calc(var(--radius) - 4px)',
			},
			keyframes: {
				'accordion-down': {
					from: { height: 0 },
					to: { height: 'var(--radix-accordion-content-height)' },
				},
				'accordion-up': {
					from: { height: 'var(--radix-accordion-content-height)' },
					to: { height: 0 },
				},
				'collapsible-down': {
					from: { height: '0', opacity: '0.85' },
					to: { height: 'var(--radix-collapsible-content-height)', opacity: '1' },
				},
				'collapsible-up': {
					from: { height: 'var(--radix-collapsible-content-height)', opacity: '1' },
					to: { height: '0', opacity: '0.85' },
				},
			},
			animation: {
				'accordion-down': 'accordion-down 0.2s ease-out',
				'accordion-up': 'accordion-up 0.2s ease-out',
				'collapsible-down': 'collapsible-down 0.32s cubic-bezier(0.32, 0.72, 0, 1)',
				'collapsible-up': 'collapsible-up 0.28s cubic-bezier(0.32, 0.72, 0, 1)',
			},
		},
	},
	plugins: [require('tailwindcss-animate')],
}
