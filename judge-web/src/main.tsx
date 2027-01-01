import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './workbench.css';
import './66-components.css';
const root = document.getElementById('root');
if (!root) throw new Error('Missing application root');
createRoot(root).render(<StrictMode><App /></StrictMode>);
