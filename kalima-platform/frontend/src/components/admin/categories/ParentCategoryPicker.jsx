import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronsUpDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

// Spelling differences that people type interchangeably in Arabic.
const normalize = (text) =>
  text
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه");

/**
 * Searchable parent picker. Every option shows the categories above it, so
 * two categories with the same name can be told apart; the search covers them too.
 */
export default function ParentCategoryPicker({ id, value, onChange, options, disabled }) {
  const { t, i18n } = useTranslation("admin");
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");

  const selected = options.find((option) => option.id === value);

  const matches = useMemo(() => {
    const query = normalize(term.trim());
    if (!query) return options;
    const words = query.split(/\s+/);
    const found = options.filter((option) => {
      const text = normalize(option.title);
      return words.every((word) => text.includes(word));
    });
    const inTitle = (option) => normalize(option.name).includes(query);
    return [...found.filter(inTitle), ...found.filter((option) => !inTitle(option))];
  }, [options, term]);

  const handleOpenChange = (next) => {
    setOpen(next);
    if (!next) setTerm("");
  };

  const choose = (next) => {
    onChange(next);
    handleOpenChange(false);
  };

  return (
    // modal: lets the list scroll while the surrounding dialog is open
    <Popover open={open} onOpenChange={handleOpenChange} modal>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className="w-full h-auto min-h-9 justify-between font-normal whitespace-normal text-start"
          data-testid="category-parent-select"
        >
          <span className="min-w-0">
            {selected ? (
              <OptionText option={selected} />
            ) : (
              t("categories.form.rootLevel")
            )}
          </span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-(--radix-popover-trigger-width) p-0"
        align="start"
        dir={i18n.dir()}
      >
        {/* Matching is done above, so cmdk's own filter is off. */}
        <Command shouldFilter={false}>
          <CommandInput
            value={term}
            onValueChange={setTerm}
            placeholder={t("categories.form.searchParent")}
            data-testid="category-parent-search"
          />
          {/* key: a new search starts from the top of the list */}
          <CommandList key={term.trim()}>
            <CommandEmpty>{t("categories.form.noParentFound")}</CommandEmpty>
            {!term.trim() && (
              <CommandItem value="none" onSelect={() => choose("none")}>
                <Check className={selected ? "opacity-0" : "opacity-100"} />
                <span className="text-muted-foreground italic">
                  {t("categories.form.rootLevel")}
                </span>
              </CommandItem>
            )}
            {matches.map((option) => (
              <CommandItem
                key={option.id}
                value={option.id}
                onSelect={() => choose(option.id)}
                data-testid={`category-parent-option-${option.id}`}
              >
                <Check className={option.id === value ? "opacity-100" : "opacity-0"} />
                <OptionText option={option} />
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function OptionText({ option }) {
  return (
    <span className="block min-w-0">
      <span className="block font-medium">{option.name}</span>
      {option.parents.length > 0 && (
        <span className="block text-xs text-muted-foreground">
          {option.parents.join(" / ")}
        </span>
      )}
    </span>
  );
}
