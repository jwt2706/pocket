import { useEffect, useId, useRef, useState } from 'react'

type DropdownOption = {
  value: string
  label: string
}

type DropdownProps = {
  ariaLabel: string
  onChange: (value: string) => void
  options: DropdownOption[]
  value: string
}

export default function Dropdown({ ariaLabel, onChange, options, value }: DropdownProps) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const rootRef = useRef<HTMLSpanElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value))
  const selectedLabel = options[selectedIndex]?.label ?? value

  useEffect(() => {
    if (open) optionRefs.current[selectedIndex]?.focus()
  }, [open, selectedIndex])

  useEffect(() => {
    if (!open) return
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsideClick)
    return () => document.removeEventListener('pointerdown', closeOnOutsideClick)
  }, [open])

  function moveFocus(index: number, offset: number) {
    const nextIndex = (index + offset + options.length) % options.length
    optionRefs.current[nextIndex]?.focus()
  }

  return (
    <span className="setting-dropdown-wrap" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="setting-dropdown"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((isOpen) => !isOpen)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            setOpen(true)
          }
        }}
      >
        {selectedLabel}
        <span className="setting-dropdown-chevron" aria-hidden="true" />
      </button>
      {open && (
        <div id={id} className="setting-dropdown-menu" role="listbox" aria-label={ariaLabel}>
          {options.map((option, index) => (
            <button
              key={option.value}
              ref={(element) => {
                optionRefs.current[index] = element
              }}
              type="button"
              role="option"
              aria-selected={option.value === value}
              className="setting-dropdown-option"
              onClick={() => {
                onChange(option.value)
                setOpen(false)
                triggerRef.current?.focus()
              }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  moveFocus(index, 1)
                } else if (event.key === 'ArrowUp') {
                  event.preventDefault()
                  moveFocus(index, -1)
                } else if (event.key === 'Home') {
                  event.preventDefault()
                  optionRefs.current[0]?.focus()
                } else if (event.key === 'End') {
                  event.preventDefault()
                  optionRefs.current[options.length - 1]?.focus()
                } else if (event.key === 'Escape') {
                  event.preventDefault()
                  setOpen(false)
                  triggerRef.current?.focus()
                }
              }}
            >
              {option.label}
            </button>
          ))}
        </div>
      )}
    </span>
  )
}
