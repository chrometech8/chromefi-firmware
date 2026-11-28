import type { CSSProperties } from 'react'
import logo from './assets/chromefi-logo.png'

export function BrandMark({ className = 'size-8', style }: { className?: string; style?: CSSProperties }) {
  return <img src={logo} alt="ChromeFi" className={className} style={style} />
}
