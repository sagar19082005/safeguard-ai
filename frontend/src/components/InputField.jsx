/**
 * Reusable input field component with accessible label and styling.
 * Defined outside parent components to preserve DOM focus across re-renders.
 */

export default function InputField({
  id,
  label,
  type = "text",
  value,
  onChange,
  required = true,
  className = "",
  ...props
}) {
  return (
    <label htmlFor={id} className="block text-sm">
      <span className="mb-1 block font-medium">{label}</span>
      <input
        id={id}
        name={id}
        type={type}
        required={required}
        value={value}
        onChange={onChange}
        className={`field ${className}`}
        {...props}
      />
    </label>
  );
}
