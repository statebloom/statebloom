---
'@statebloom/ui': patch
---

`sb-number-input` shows and reads the name of a currency or a unit for every number (#934). In Serbian,
Croatian, Bosnian and Sorbian the name was missing for amounts such as 1.21, in Irish for 7 to 10, in Filipino
for 4, 6 and 9, and in Breton for a million, and a text typed with that name was refused.
