import { forwardRef, type InputHTMLAttributes, type TextareaHTMLAttributes } from 'react'

type InputProps = InputHTMLAttributes<HTMLInputElement> & { density?: 'compact' | 'standard' }

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { density = 'standard', className = '', ...props }, ref,
) {
  return <input {...props} ref={ref}
    className={`ui-field ${density === 'compact' ? 'h-[26px] text-xs' : 'h-8'} ${className}`} />
})

export const SearchField = forwardRef<HTMLInputElement, InputProps>(function SearchField(props, ref) {
  return <Input type="search" density="compact" {...props} ref={ref} />
})

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className = '', ...props }, ref,
) {
  return <textarea {...props} ref={ref} className={`ui-field py-2 ${className}`} />
})
