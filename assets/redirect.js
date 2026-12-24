/* старые ссылки на справочник: index.html#/v/… → catalog.html#/v/… */
if (location.hash.indexOf("#/") === 0) location.replace("catalog.html" + location.search + location.hash);
