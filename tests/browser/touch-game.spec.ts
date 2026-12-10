import {test,expect} from "@playwright/test";
test.use({launchOptions:{args:["--enable-unsafe-swiftshader","--use-angle=swiftshader"]}});
test("touch player enters the 3D scene and opens the storm confirmation",async({page},info)=>{
  test.skip(info.project.name!=="touch");
  test.setTimeout(90000);
  await page.goto("/lobby");
  await page.getByRole("button",{name:"Создать комнату",exact:true}).tap();
  await page.getByRole("button",{name:"Я готов",exact:true}).tap();
  await page.getByRole("button",{name:"Начать игру",exact:true}).tap();
  const dialog=page.getByRole("dialog",{name:"Игра Наш район"});
  await dialog.getByRole("button",{name:/Выйти на улицу/}).tap({timeout:45000});
  await dialog.getByRole("button",{name:/Встретить грозу/}).tap();
  await expect(dialog.getByRole("button",{name:"Да, встретить грозу"})).toBeVisible();
});
