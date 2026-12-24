// Windows UI Automation(UIAutomationCore.dll)에서 쓰는 것만 옮겨 적은 선언. 메서드 순서가 곧 약속이라 바꾸면 안 된다.
// 관리형 도구(System.Windows.Automation)를 안 쓰는 까닭: 누를 때마다 창을 앞으로 가져오려 하고, 그걸 끌 수가 없다.
using System;
using System.Runtime.InteropServices;

namespace CemongUia {
  [ComImport, Guid("e22ad333-b25f-460c-83d0-0581107395c9")] public class Automation { } // CUIAutomation8

  [ComImport, Guid("352ffba8-0973-437c-a61f-f64cafd81df9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface ICondition { }

  [StructLayout(LayoutKind.Sequential)] public struct Point { public int x, y; }
  [ComImport, Guid("34723aff-0c9d-49d0-9896-7ab52df8cd8a"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IAutomation {
    int CompareElements(IElement a, IElement b);
    void _2(); void _3();
    IElement ElementFromHandle(IntPtr hwnd);
    IElement ElementFromPoint(Point at);
    IElement GetFocusedElement();
    void _7();
    IElement ElementFromHandleBuildCache(IntPtr hwnd, ICache cache);
    void _9(); void _10(); void _11();
    IWalker ControlViewWalker();
    void _13();
    IWalker RawViewWalker();
    void _15();
    ICondition ControlViewCondition();
    void _17();
    ICache CreateCacheRequest();
    void _19(); void _20();
    ICondition CreatePropertyCondition(int property, [MarshalAs(UnmanagedType.Struct)] object value);
    void _22(); void _23(); void _24(); void _25();
    ICondition CreateOrCondition(ICondition a, ICondition b);
    void _27(); void _28(); void _29(); void _30(); void _31(); void _32(); void _33(); void _34(); void _35(); void _36(); void _37(); void _38(); void _39(); void _40(); void _41();
    void _42(); void _43(); void _44(); void _45(); void _46(); void _47(); void _48(); void _49(); void _50(); void _51(); void _52(); void _53(); void _54(); void _55(); void _56();
    void SetAutoSetFocus(int on);
    void _58();
    void SetConnectionTimeout(uint ms);
    void _60();
    void SetTransactionTimeout(uint ms);
  }
  [ComImport, Guid("d22108aa-8ac5-49a5-837b-37bbb3d7591e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IElement {
    void SetFocus();
    void _2(); void _3();
    IElements FindAll(int scope, ICondition condition);
    void _5(); void _6();
    IElement BuildUpdatedCache(ICache cache);
    [return: MarshalAs(UnmanagedType.Struct)] object GetCurrentPropertyValue(int property);
    void _9(); void _10();
    [return: MarshalAs(UnmanagedType.Struct)] object GetCachedPropertyValueEx(int property, int ignoreDefault);
    void _12(); void _13();
    [return: MarshalAs(UnmanagedType.IUnknown)] object GetCurrentPattern(int pattern);
    void _15(); void _16();
    IElements GetCachedChildren();
  }
  [ComImport, Guid("14314595-b4bc-4055-95f2-58f2e42c9855"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IElements { int Length(); IElement GetElement(int index); }
  [ComImport, Guid("b32a92b5-bc25-4078-9c08-d7ee95c48e03"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface ICache {
    void AddProperty(int property);
    void _2(); void _3(); void _4();
    void SetTreeScope(int scope);
    void _6();
    void SetTreeFilter(ICondition filter);
  }
  [ComImport, Guid("4042c624-389c-4afc-a630-9df854a541fc"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IWalker { IElement GetParentElement(IElement element); }

  [ComImport, Guid("fb377fbe-8ea6-46d5-9c73-6499642d3059"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IInvoke { void Invoke(); }
  [ComImport, Guid("94cf8058-9b8d-4ab9-8bfd-4cd0a33c8c70"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IToggle { void Toggle(); int State(); }
  [ComImport, Guid("a8efa66a-0fda-421a-9194-38021f3578ea"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface ISelectionItem { void Select(); void _2(); void _3(); int IsSelected(); }
  [ComImport, Guid("619be086-1f4e-4ee4-bafa-210128738730"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IExpand { void Expand(); void Collapse(); int State(); }
  [ComImport, Guid("a94cd8b1-0844-4cd6-9d2d-640537ab39e9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IValue {
    void SetValue([MarshalAs(UnmanagedType.BStr)] string text);
    [return: MarshalAs(UnmanagedType.BStr)] string Value();
    int IsReadOnly();
  }
  [ComImport, Guid("32eba289-3583-42c9-9c59-3b6d9a1e9b6a"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IText { void _1(); void _2(); void _3(); void _4(); IRange DocumentRange(); }
  [ComImport, Guid("a543cc6a-f4ae-494b-8239-c814481187a8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IRange {
    void _1(); void _2(); void _3(); void _4(); void _5(); void _6(); void _7(); void _8(); void _9();
    [return: MarshalAs(UnmanagedType.BStr)] string GetText(int max);
  }
  [ComImport, Guid("88f4d42a-e881-459d-a77c-73bbbb7e02dc"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface IScroll { void Scroll(int horizontal, int vertical); void _2(); void _3(); double Percent(); void _5(); void _6(); void _7(); int Scrollable(); }
  [ComImport, Guid("828055ad-355b-4435-86d5-3b51c14a9b1b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] public interface ILegacy { void _1(); void DoDefaultAction(); }
}
