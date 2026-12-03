import React, { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';

const poses = { idle: 'idle', reading: 'reading-left', thinking: 'deciding', working: 'working', waiting: 'waiting', happy: 'happy', concerned: 'concerned' };
const alternateGaze = { reading: 'reading-right', thinking: 'deciding-right' };
const gestures = {
  listening: { transform: 'rotate(-4deg)' },
  attentive: { transform: 'translateY(-1px)' },
  inspecting: { transform: 'rotate(3deg)' },
  navigating: { transform: 'translateX(2px) rotate(3deg)' },
  puzzled: { transform: 'rotate(-5deg)' },
  rethinking: { transform: ['rotate(-1deg)', 'rotate(3deg)', 'rotate(0deg)'] },
  curious: { transform: 'rotate(-5deg) translateY(-1px)' },
  access: { transform: 'translateY(2px)' },
  idle: { transform: ['translateY(0px)', 'translateY(-2px)', 'translateY(0px)'] },
  reading: { transform: ['rotate(-1deg)', 'rotate(1deg)', 'rotate(-1deg)'] },
  thinking: { transform: ['rotate(-2deg)', 'rotate(0deg)', 'rotate(-2deg)'] },
  working: { transform: 'translateX(1px) rotate(2deg)' },
  waiting: { transform: 'rotate(-1deg)' },
  happy: { transform: ['translateY(0px)', 'translateY(-5px)', 'translateY(0px)'] },
  concerned: { transform: 'translateY(2px) rotate(-2deg)' },
};
export function Robot({ mood, dragging = false }) {
  const reduced = useReducedMotion();
  const [visible, setVisible] = useState(!document.hidden);
  const [hostVisible, setHostVisible] = useState(true);
  const [blink, setBlink] = useState(false), [scan, setScan] = useState(false);
  const [faceFailed, setFaceFailed] = useState(false), [shellFailed, setShellFailed] = useState(false);
  const moving = visible && hostVisible && !reduced && !dragging;
  useEffect(() => {
    const update = () => setVisible(!document.hidden);
    const host = event => {
      if (event.source === parent && event.origin !== location.origin && event.data?.type === 'clickflow:visibility') setHostVisible(event.data.visible === true);
    };
    document.addEventListener('visibilitychange', update);
    addEventListener('message', host);
    return () => { document.removeEventListener('visibilitychange', update); removeEventListener('message', host); };
  }, []);
  useEffect(() => { setFaceFailed(false); }, [mood]);
  useEffect(() => {
    setBlink(false); setScan(false);
    if (!moving) return;
    let release;
    const timer = setInterval(() => {
      if (alternateGaze[mood]) setScan(value => !value);
      else { setBlink(true); release = setTimeout(() => setBlink(false), mood === 'waiting' ? 260 : 140); }
    }, mood === 'reading' ? 850 : mood === 'thinking' ? 1500 : mood === 'waiting' ? 3800 : 4800);
    return () => { clearInterval(timer); clearTimeout(release); };
  }, [mood, moving]);
  const face = moving && blink ? 'blink' : moving && scan && alternateGaze[mood] ? alternateGaze[mood] : poses[mood] || mood;
  const looping = ['idle', 'reading', 'thinking'].includes(mood);
  return <motion.span className={`robot-pose mood-${mood}`} aria-hidden="true" data-expression={mood}
    initial={false} animate={moving ? gestures[mood] : { transform: 'none' }}
    transition={{ duration: moving ? looping ? 3.2 : ['happy', 'rethinking'].includes(mood) ? 0.6 : 0.2 : 0, repeat: moving && looping ? Infinity : 0, ease: 'easeInOut' }}>
    <img className="pixel-robot" src={shellFailed ? 'assets/icon-128.png' : 'assets/pixel-bot.png'} draggable={false} alt=""
      onError={() => setShellFailed(true)} />
    {!faceFailed && !shellFailed && <img className="pixel-face" src={`assets/faces/${face}.svg`} draggable={false} alt="" onError={() => setFaceFailed(true)} />}
  </motion.span>;
}
