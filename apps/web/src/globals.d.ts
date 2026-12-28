declare const __APP_VERSION__: string;
declare const __SOURCE_URL__: string;
declare const __CHANGED_SOURCE_URL__: string | null;

interface Element {
  scrollIntoView(arg?: boolean | ScrollIntoViewOptions): Promise<void> | undefined;
  scroll(options?: ScrollToOptions): Promise<void> | undefined;
  scroll(x: number, y: number): Promise<void> | undefined;
  scrollTo(options?: ScrollToOptions): Promise<void> | undefined;
  scrollTo(x: number, y: number): Promise<void> | undefined;
  scrollBy(options?: ScrollToOptions): Promise<void> | undefined;
  scrollBy(x: number, y: number): Promise<void> | undefined;
}
interface Window {
  scroll(options?: ScrollToOptions): Promise<void> | undefined;
  scroll(x: number, y: number): Promise<void> | undefined;
  scrollTo(options?: ScrollToOptions): Promise<void> | undefined;
  scrollTo(x: number, y: number): Promise<void> | undefined;
  scrollBy(options?: ScrollToOptions): Promise<void> | undefined;
  scrollBy(x: number, y: number): Promise<void> | undefined;
}
