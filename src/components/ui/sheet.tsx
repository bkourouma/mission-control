"use client"

import * as React from "react"
import { Dialog as SheetPrimitive } from "@base-ui/react/dialog"
import { XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

type SheetSide = "right" | "left" | "bottom"

const sideClasses: Record<SheetSide, string> = {
  right:
    "inset-y-0 right-0 h-dvh w-[min(28rem,100%)] border-l pt-[env(safe-area-inset-top)] data-starting-style:translate-x-full data-ending-style:translate-x-full",
  left: "inset-y-0 left-0 h-dvh w-[min(28rem,100%)] border-r pt-[env(safe-area-inset-top)] data-starting-style:-translate-x-full data-ending-style:-translate-x-full",
  bottom:
    "inset-x-0 bottom-0 max-h-[90dvh] w-full rounded-t-xl border-t data-starting-style:translate-y-full data-ending-style:translate-y-full",
}

/** Sous 768 px, un panneau latéral devient un tiroir bas. */
const responsiveClasses =
  "max-md:inset-x-0 max-md:top-auto max-md:bottom-0 max-md:h-auto max-md:max-h-[90dvh] max-md:w-full max-md:rounded-t-xl max-md:border-x-0 max-md:border-t max-md:pt-0 max-md:data-starting-style:translate-x-0 max-md:data-starting-style:translate-y-full max-md:data-ending-style:translate-x-0 max-md:data-ending-style:translate-y-full"

/** Classes de position du panneau (exportée pour les tests). */
function sheetSideClassName(side: SheetSide, responsive = false) {
  return cn(sideClasses[side], responsive && side !== "bottom" && responsiveClasses)
}

function Sheet(props: SheetPrimitive.Root.Props) {
  return <SheetPrimitive.Root {...props} />
}

function SheetTrigger(props: SheetPrimitive.Trigger.Props) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />
}

function SheetClose(props: SheetPrimitive.Close.Props) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />
}

function SheetContent({
  className,
  children,
  side = "right",
  responsive = false,
  showCloseButton = true,
  ...props
}: Omit<SheetPrimitive.Popup.Props, "className"> & {
  className?: string
  side?: SheetSide
  responsive?: boolean
  showCloseButton?: boolean
}) {
  return (
    <SheetPrimitive.Portal>
      <SheetPrimitive.Backdrop
        data-slot="sheet-overlay"
        className="fixed inset-0 z-50 bg-overlay transition-opacity duration-200 ease-out data-starting-style:opacity-0 data-ending-style:opacity-0 motion-reduce:transition-none"
      />
      <SheetPrimitive.Popup
        data-slot="sheet-content"
        data-side={side}
        className={cn(
          "fixed z-50 flex flex-col overflow-hidden border-border bg-popover pb-[env(safe-area-inset-bottom)] text-popover-foreground shadow-lg outline-none transition-transform duration-200 ease-out motion-reduce:transition-none",
          sheetSideClassName(side, responsive),
          className
        )}
        {...props}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain *:shrink-0">
          {children}
        </div>
        {showCloseButton && (
          <SheetPrimitive.Close
            data-slot="sheet-close"
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                className={cn(
                  "absolute right-2 pointer-coarse:size-11",
                  side === "bottom"
                    ? "top-2"
                    : "top-[calc(env(safe-area-inset-top)+0.5rem)]",
                  responsive && "max-md:top-2"
                )}
              />
            }
          >
            <XIcon aria-hidden />
            <span className="sr-only">Fermer</span>
          </SheetPrimitive.Close>
        )}
      </SheetPrimitive.Popup>
    </SheetPrimitive.Portal>
  )
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex flex-col gap-1 p-4 pr-14", className)}
      {...props}
    />
  )
}

/** Zone centrale qui défile ; l'en-tête et le pied restent visibles. */
function SheetBody({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-body"
      className={cn("min-h-0 flex-1 shrink! overflow-y-auto overscroll-contain px-4 pb-4 type-body", className)}
      {...props}
    />
  )
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn("mt-auto flex flex-col-reverse gap-2 border-t p-4 sm:flex-row sm:justify-end", className)}
      {...props}
    />
  )
}

function SheetTitle({ className, ...props }: SheetPrimitive.Title.Props) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn("type-card-title", className)}
      {...props}
    />
  )
}

function SheetDescription({ className, ...props }: SheetPrimitive.Description.Props) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("type-caption text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Sheet,
  SheetBody,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  sheetSideClassName,
  type SheetSide,
}
