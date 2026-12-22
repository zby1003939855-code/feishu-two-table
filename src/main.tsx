import React from 'react';
import ReactDOM from 'react-dom/client';
import '@semi-bot/semi-theme-feishu-dashboard/semi.min.css';
import { App } from './App';
import './styles.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
