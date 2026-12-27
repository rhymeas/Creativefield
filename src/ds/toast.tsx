/* Toasts: quiet confirmation after an action ("Saved", "Copied"). There is no error tone: a failure never uses a
   toast, it is a ProblemCard or a Notice (rule 36), so it stays until the person has seen it. */
import {createContext,useCallback,useContext,useState,type ReactNode} from "react";
import {Check} from "lucide-react";

type Toast = { id: number; text: string };
const ToastContext = createContext<(text: string) => void>(() => {});
export const useToast = () => useContext(ToastContext);
export function ToastHost({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="ds-toasts" aria-live="polite">
        {toasts.map((t) => (
          <span key={t.id} className="ds-toast">
            <Check size={14} />
            {t.text}
          </span>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
