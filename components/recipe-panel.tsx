import type {ReactNode} from "react";
import styles from "./items.module.css";
import recipe from "./recipe-products.module.css";

export function RecipePanel({actions,rows,afterRows,yieldFields,costFields,children}:{
 actions?:ReactNode; rows:ReactNode; afterRows?:ReactNode;yieldFields:ReactNode;costFields:ReactNode;children?:ReactNode;
}){
 return <section className={styles.panel} aria-label="Recipe">
  <div className={styles.sectionHeading}><h2>Recipe</h2>{actions}</div>
  <div className={recipe.recipeWrap}><table className={recipe.recipeTable}>
   <thead><tr><th scope="col">Ingredient</th><th scope="col">Qty</th><th scope="col">Unit</th><th scope="col">Cost</th></tr></thead>
   <tbody>{rows}</tbody>
  </table></div>
  {afterRows}
  <div className={recipe.recipeFooter}>
   <div className={recipe.yieldSection}>{yieldFields}</div>
   <div className={recipe.costSummary}>{costFields}</div>
  </div>
  {children}
 </section>;
}
