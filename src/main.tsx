import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/manrope'
import '@fontsource/ibm-plex-mono/400.css'
import './index.css'
import App from './App'

const root = document.getElementById('root')
if (!root) throw new Error('MIX Configurator has no root element.')

createRoot(root).render(<StrictMode><App /></StrictMode>)
